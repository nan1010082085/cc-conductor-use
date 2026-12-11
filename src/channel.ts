// 通道：Claude ⇄ agent 的持续会话管道。
// 连续性由 agent 自带 resume/continue 保证（同一 workspace 内续最近会话），
// ccu 负责管道编排：消息下行、回复上行、transcript 留档、超时管控。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { ccuHome, type Task } from './store.ts';
import { getAdapter } from './adapters/index.ts';
import { launchVisible } from './visible.ts';

export interface ChannelTurn {
  n: number;
  message: string;
  agentSessionId?: string;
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

export async function send(id: string, message: string, opts: { timeoutMs?: number; resume?: boolean; visible?: boolean } = {}): Promise<{ status: string; reply: string }> {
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

  if (opts.visible) {
    // 可见工作：agent 在真实 Terminal 窗口里干活（输入输出肉眼可见），tee 同步落日志
    launchVisible(cmdObj.cmd, cmdObj.args, { cwd: ch.workspace, logPath });
    const status = await waitExitMark(logPath, timeoutMs);
    const cur0 = getChannel(id);
    const t0 = cur0.turns.find((x) => x.n === n);
    if (t0) {
      t0.status = status as ChannelTurn['status'];
      t0.endedAt = new Date().toISOString();
      const m = readTurnLog(id, n).match(/session id:\s*([0-9a-f-]{36})/i);
      if (m) t0.agentSessionId = m[1];
    }
    saveChannel(cur0);
    return { status, reply: readTurnLog(id, n) };
  }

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
    const m = readTurnLog(id, n).match(/session id:\s*([0-9a-f-]{36})/i);
    if (m) turn.agentSessionId = m[1];
  }
  saveChannel(cur);
  return { status, reply: readTurnLog(id, n) };
}

async function waitExitMark(logPath: string, timeoutMs: number): Promise<string> {
  // 可见模式收尾：轮询日志里的 CCU_EXIT_<code> 标记
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(logPath)) {
      const s = fs.readFileSync(logPath, 'utf8');
      const m = s.match(/^CCU_EXIT_(\d+)/m);
      if (m) {
        fs.writeFileSync(logPath, s.replace(/^CCU_EXIT_\d+\n?/m, ''), 'utf8');
        return Number(m[1]) === 0 ? 'done' : 'rejected';
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return 'timeout';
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
    lines.push(`## [${t.n}] 我 → ${ch.agent}（${t.status}${t.agentSessionId ? `，agent 侧会话: ${t.agentSessionId}` : ''}）`);
    lines.push(t.message);
    lines.push('');
    lines.push(`## [${t.n}] ${ch.agent} 回复`);
    lines.push(readTurnLog(id, t.n).trim() || '(无输出)');
  }
  const s = lines.join('\n');
  if (!tail || tail <= 0) return s;
  return s.split('\n').slice(-tail).join('\n');
}


export function listChannels(workspace?: string): Channel[] {
  const root = path.join(ccuHome(), 'channels');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .map((id) => {
      try {
        return getChannel(id);
      } catch {
        return null;
      }
    })
    .filter((c): c is Channel => c !== null)
    .filter((c) => (workspace ? c.workspace === workspace : true));
}

/** 实时观看：打印已发消息并跟随当前轮 agent 输出流，直到本轮结束 */
export async function watch(id: string, out: (line: string) => void = console.log): Promise<void> {
  out(`─── 观看通道 ${id} ───`);
  for (;;) {
    const ch = getChannel(id);
    const cur = ch.turns[ch.turns.length - 1];
    if (!cur) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    out(`\n▶ 我发给 ${ch.agent}：\n${cur.message}`);
    const logPath = path.join(channelDir(id), 'turns', `${cur.n}.log`);
    let pos = 0;
    out(`\n◀ ${ch.agent} 输出（实时）：`);
    let lastStatus = 'running';
    for (;;) {
      const c2 = getChannel(id).turns.find((x) => x.n === cur.n);
      if (fs.existsSync(logPath)) {
        const s = fs.readFileSync(logPath, 'utf8');
        if (s.length > pos) {
          s.slice(pos).split('\n').filter(Boolean).forEach(out);
          pos = s.length;
        }
      }
      if (c2 && c2.status !== 'running') {
        lastStatus = c2.status;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    out(`\n（第 ${cur.n} 轮 ${lastStatus}，继续等下一条…Ctrl+C 退出）`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
