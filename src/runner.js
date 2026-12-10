import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getTask, updateTask, taskDir } from './store.js';
import { createWorkspace } from './workspace.js';
import { getAdapter } from './adapters/index.js';
import { buildPrompt } from './prompt.js';

const running = new Map(); // id -> {promise, proc}
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

export function wrapCommand(cmdObj, task, adapter) {
  if (!adapter.supportsVr) return cmdObj;
  const refs = path.join(taskDir(task.id), 'refs');
  const hasImage =
    fs.existsSync(refs) &&
    fs.readdirSync(refs).some((f) => IMAGE_EXT.includes(path.extname(f).toLowerCase()));
  if (!hasImage) return cmdObj;
  // vr 包裹（vision-relay）：vr <cmd> <args...> 透传启动，看图编码
  return { cmd: 'vr', args: [cmdObj.cmd, ...cmdObj.args] };
}

export async function dispatch(task) {
  const promptPath = path.join(taskDir(task.id), 'prompt.md');
  fs.mkdirSync(taskDir(task.id), { recursive: true });
  fs.writeFileSync(promptPath, buildPrompt(task, task.feedbackHistory || []), 'utf8');

  let t = task;
  if (!t.workspace) t = createWorkspace(t);

  const adapter = getAdapter(t.agent);
  const cmdObj = adapter.buildCommand(t, promptPath);
  const wrapped = wrapCommand(cmdObj, t, adapter);

  const logPath = path.join(taskDir(t.id), 'run.log');
  const logFd = fs.openSync(logPath, 'a');

  t = updateTask(t.id, { status: 'running' });

  const proc = spawn(wrapped.cmd, wrapped.args, {
    cwd: t.workspace,
    detached: false,
    stdio: ['ignore', logFd, logFd],
  });
  updateTask(t.id, { pid: proc.pid });

  const promise = new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    const finish = (patch) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fs.closeSync(logFd);
      running.delete(t.id);
      resolve(updateTask(t.id, patch));
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill('SIGKILL');
      } catch {
        /* 已退出 */
      }
      // 兜底：exit 事件 1s 内不来也强制收尾
      setTimeout(() => finish({ status: 'timeout' }), 1000).unref();
    }, t.timeoutMs);
    proc.on('error', (e) => finish({ status: 'rejected', lastError: String(e.message || e) }));
    proc.on('exit', (code) => {
      if (timedOut) return finish({ status: 'timeout' });
      if (code === 0) finish({ status: 'done' });
      else finish({ status: 'rejected', lastError: `exit code ${code}` });
    });
  });

  running.set(t.id, { promise, proc });
  return t;
}

export async function dispatchFeedback(task, message) {
  const round = task.round + 1;
  if (round > task.maxRounds) {
    return updateTask(task.id, { status: 'escalated', round });
  }
  const feedbackHistory = [...(task.feedbackHistory || []), message];
  const t = updateTask(task.id, { round, feedbackHistory });
  return dispatch(t);
}

export function status(task) {
  return { status: task.status, round: task.round, running: task.status === 'running' };
}

export function readLog(id, tail) {
  const logPath = path.join(taskDir(id), 'run.log');
  if (!fs.existsSync(logPath)) return '';
  const s = fs.readFileSync(logPath, 'utf8');
  if (!tail || tail <= 0) return s;
  return s.split('\n').slice(-tail).join('\n');
}

export async function waitForTask(id, timeoutMs = 30 * 60 * 1000) {
  const entry = running.get(id);
  if (entry) return entry.promise;
  // 进程不在本会话内（或已完成）：轮询终态
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const t = getTask(id);
    if (t.status !== 'created' && t.status !== 'running') return t;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waitForTask timed out: ${id}`);
}
