import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Task } from './store.ts';
import { getTask, updateTask, taskDir } from './store.ts';
import { currentBranch, resolveBaseBranch, headSha } from './workspace.ts';
import { getAdapter, type Adapter, type Command } from './adapters/index.ts';
import { buildPrompt } from './prompt.ts';
import { createChannel, send as channelSend, saveChannel } from './channel.ts';

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

export function wrapCommand(cmdObj: Command, task: Task, adapter: Adapter): Command {
  if (!adapter.supportsVr) return cmdObj;
  const refs = path.join(taskDir(task.id), 'refs');
  const hasImage =
    fs.existsSync(refs) &&
    fs.readdirSync(refs).some((f) => IMAGE_EXT.includes(path.extname(f).toLowerCase()));
  if (!hasImage) return cmdObj;
  // vr 包裹（vision-relay）：vr <cmd> <args...> 透传启动，看图编码
  return { cmd: 'vr', args: [cmdObj.cmd, ...cmdObj.args], timeoutMs: cmdObj.timeoutMs };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 对账：supervisor 落盘的结果 → meta；僵尸 running 收尾
export function settleFromSupervisor(task: Task): Task {
  if (task.status !== 'running') return task;
  const sp = path.join(taskDir(task.id), 'status.json');
  if (fs.existsSync(sp)) {
    const s = JSON.parse(fs.readFileSync(sp, 'utf8')) as { status: string; pid?: number; lastError?: string };
    return updateTask(task.id, {
      status: s.status as Task['status'],
      pid: s.pid,
      ...(s.lastError ? { lastError: s.lastError } : {}),
    });
  }
  if (task.pid && !alive(task.pid as number)) {
    return updateTask(task.id, { status: 'rejected', lastError: 'orphaned run (supervisor died)' });
  }
  return task;
}

export async function dispatch(task: Task): Promise<Task> {
  const dir = taskDir(task.id);
  const promptPath = path.join(dir, 'prompt.md');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(promptPath, buildPrompt(task, (task.feedbackHistory as string[]) || []), 'utf8');

  // 职责边界：ccu 不建 worktree/分支——在给定工作区（默认 repo）派发，
  // git 隔离由调用方（Claude/用户）用 git 创建后经 --workspace 传入。
  let t = task;
  if (!t.workspace) t = updateTask(t.id, { workspace: t.repo });
  const ws = t.workspace ?? t.repo;
  if (!t.branch) {
    t = updateTask(t.id, {
      branch: currentBranch(ws),
      baseBranch: currentBranch(t.repo) ?? resolveBaseBranch(t.repo),
      baseSha: headSha(ws) ?? headSha(t.repo),
    });
  }

  const adapter = getAdapter(t.agent);
  const cmdObj = adapter.buildCommand(t, promptPath);
  const wrapped = wrapCommand(cmdObj, t, adapter);

  const job = {
    cmd: wrapped.cmd,
    args: wrapped.args,
    cwd: t.workspace!,
    logPath: path.join(dir, 'run.log'),
    statusFile: path.join(dir, 'status.json'),
    pidFile: path.join(dir, 'agent.pid'),
    timeoutMs: t.timeoutMs,
  };
  const jobPath = path.join(dir, 'job.json');
  fs.writeFileSync(jobPath, JSON.stringify(job), 'utf8');
  // 清掉上一轮的 status.json，避免旧结果误判新一轮
  if (fs.existsSync(job.statusFile)) fs.unlinkSync(job.statusFile);

  // 独立 supervisor：detached + unref，dispatch 即刻返回，收尾由 supervisor 落盘
  // （dev 跑 src/supervisor.ts，发布跑 dist/supervisor.js，按同目录存在性选择）
  const here = new URL('.', import.meta.url).pathname;
  const supervisorPath = fs.existsSync(path.join(here, 'supervisor.ts'))
    ? path.join(here, 'supervisor.ts')
    : path.join(here, 'supervisor.js');
  const sup = spawn(process.execPath, [supervisorPath, jobPath], {
    detached: true,
    stdio: 'ignore',
  });
  sup.unref();

  // 通道化：首轮=任务书派发，登记进通道（后续打回在同一会话内追问）
  const ch = createChannel({ agent: t.agent, workspace: t.workspace!, title: t.title, timeoutMs: t.timeoutMs, taskId: t.id });
  ch.turns.push({ n: 1, message: buildPrompt(t, (t.feedbackHistory as string[]) || []), status: 'running', startedAt: new Date().toISOString() });
  saveChannel(ch);

  return updateTask(t.id, { status: 'running', pid: sup.pid, channelId: ch.id });
}

export async function dispatchFeedback(task: Task, message: string): Promise<Task> {
  if (task.status === 'running') {
    throw new Error('cannot feedback while task is running — 等任务完成或超时后再打回，避免双 agent 互踩同一工作区');
  }
  const round = task.round + 1;
  if (round > task.maxRounds) {
    return updateTask(task.id, { status: 'escalated', round });
  }
  const feedbackHistory = [...((task.feedbackHistory as string[]) || []), message];
  // 通道化：打回 = 同一会话内追问（agent 原生 resume/continue），不重开新会话
  let t = updateTask(task.id, { round, feedbackHistory, status: 'running' });
  const chId = (t.channelId as string) ?? createChannel({ agent: t.agent, workspace: t.workspace!, title: t.title, timeoutMs: t.timeoutMs, taskId: t.id }).id;
  const r = await channelSend(chId, message, { timeoutMs: t.timeoutMs, resume: true });
  const status = r.status === 'done' ? 'done' : r.status === 'timeout' ? 'timeout' : 'rejected';
  return updateTask(t.id, { status, lastError: status === 'done' ? undefined : `turn ${round} ${status}` });
}

export function status(task: Task): { status: string; round: number; running: boolean } {
  const t = settleFromSupervisor(task);
  return { status: t.status, round: t.round, running: t.status === 'running' };
}

export function readLog(id: string, tail?: number): string {
  const logPath = path.join(taskDir(id), 'run.log');
  if (!fs.existsSync(logPath)) return '';
  const s = fs.readFileSync(logPath, 'utf8');
  if (!tail || tail <= 0) return s;
  return s.split('\n').slice(-tail).join('\n');
}

export async function waitForTask(id: string, timeoutMs = 30 * 60 * 1000): Promise<Task> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const t = settleFromSupervisor(getTask(id));
    if (t.status !== 'created' && t.status !== 'running') return t;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`waitForTask timed out: ${id}`);
}
