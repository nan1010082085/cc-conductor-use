// 通道：Claude ⇄ agent 的持续会话管道。
// 连续性由 agent 自带 resume/continue 保证（同一 workspace 内续最近会话），
// ccu 负责管道编排：消息下行、回复上行、transcript 留档、超时管控。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { ccuHome, type Task } from './store.ts';
import { getAdapter } from './adapters/index.ts';

export interface ChannelTurn {
  n: number;
  message: string;
  status: 'running' | 'done' | 'rejected' | 'timeout';
  startedAt: string;
  endedAt?: string;
}

export interface Channel {
  id: string;
  taskId?: string;
  agent: string;
  workspace: string;
  title: string;
  timeoutMs: number;
  createdAt: string;
  turns: ChannelTurn[];
}

export function channelDir(id: string): string {
  return path.join(ccuHome(), 'channels', id);
}

function metaPath(id: string): string {
  return path.join(channelDir(id), 'meta.json');
}

export function saveChannel(ch: Channel): Channel {
  fs.mkdirSync(channelDir(ch.id), { recursive: true });
  fs.writeFileSync(metaPath(ch.id), JSON.stringify(ch, null, 2), 'utf8');
  return ch;
}

export function createChannel(input: { agent: string; workspace: string; title: string; timeoutMs?: number; taskId?: string }): Channel {
  const id = `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString('hex')}`;
  return saveChannel({
    id,
    taskId: input.taskId,
    agent: input.agent,
    workspace: input.workspace,
    title: input.title,
    timeoutMs: input.timeoutMs ?? 1800000,
    createdAt: new Date().toISOString(),
    turns: [],
  });
}

export function getChannel(id: string): Channel {
  const p = metaPath(id);
  if (!fs.existsSync(p)) throw new Error(`channel not found: ${id}`);
  return JSON.parse(fs.readFileSync(p, 'utf8')) as Channel;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function send(id: string, message: string, opts: { timeoutMs?: number; resume?: boolean } = {}): Promise<{ status: string; reply: string }> {
  const ch = getChannel(id);
  const n = ch.turns.length + 1;
  const useResume = opts.resume ?? ch.turns.length > 0;
  const timeoutMs = opts.timeoutMs ?? ch.timeoutMs;
  const turnDir = path.join(channelDir(id), 'turns');
  fs.mkdirSync(turnDir, { recursive: true });
  const promptPath = path.join(turnDir, `${n}.md`);
  fs.writeFileSync(promptPath, message, 'utf8');
  const logPath = path.join(turnDir, `${n}.log`);

  const adapter = getAdapter(ch.agent);
  // 适配器只需要 timeoutMs/提示词通道；通道消息即提示词
  const pseudoTask = { id: `${id}-t${n}`, timeoutMs } as Task;
  const cmdObj = useResume
    ? (adapter.buildFollowUpCommand ?? adapter.buildCommand)(pseudoTask, promptPath)
    : adapter.buildCommand(pseudoTask, promptPath);

  ch.turns.push({ n, message, status: 'running', startedAt: new Date().toISOString() });
  saveChannel(ch);

  const logFd = fs.openSync(logPath, 'a');
  const proc = spawn(cmdObj.cmd, cmdObj.args, {
    cwd: ch.workspace,
    detached: true,
    stdio: ['ignore', logFd, logFd],
  });

  const status: string = await new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    const finish = (s: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
      } catch {
        /* 已退出 */
      }
      try {
        fs.closeSync(logFd);
      } catch {
        /* 忽略 */
      }
      resolve(s);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
      } catch {
        /* 已退出 */
      }
      setTimeout(() => finish('timeout'), 1000).unref();
    }, timeoutMs);
    proc.on('error', () => finish('rejected'));
    proc.on('exit', (code) => {
      if (timedOut) return finish('timeout');
      finish(code === 0 ? 'done' : 'rejected');
    });
    // 兜底：进程秒退时 pid 已死也要收尾
    if (proc.pid && !alive(proc.pid)) {
      /* exit 事件会随后到达，无需处理 */
    }
  });

  const cur = getChannel(id);
  const turn = cur.turns.find((t) => t.n === n);
  if (turn) {
    turn.status = status as ChannelTurn['status'];
    turn.endedAt = new Date().toISOString();
  }
  saveChannel(cur);
  return { status, reply: readTurnLog(id, n) };
}

export function readTurnLog(id: string, n: number): string {
  const p = path.join(channelDir(id), 'turns', `${n}.log`);
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  // 首轮=任务派发（supervisor 落 run.log）：transcript 从任务档案回读
  const ch = getChannel(id);
  if (n === 1 && ch.taskId) {
    const rp = path.join(ccuHome(), 'tasks', ch.taskId, 'run.log');
    if (fs.existsSync(rp)) return fs.readFileSync(rp, 'utf8');
  }
  return '';
}

export function log(id: string, tail?: number): string {
  const ch = getChannel(id);
  const lines: string[] = [`─── 通道 ${ch.id}（${ch.agent} @ ${ch.workspace}）───`];
  for (const t of ch.turns) {
    lines.push('');
    lines.push(`## [${t.n}] 我 → ${ch.agent}（${t.status}）`);
    lines.push(t.message);
    lines.push('');
    lines.push(`## [${t.n}] ${ch.agent} 回复`);
    lines.push(readTurnLog(id, t.n).trim() || '(无输出)');
  }
  const s = lines.join('\n');
  if (!tail || tail <= 0) return s;
  return s.split('\n').slice(-tail).join('\n');
}
