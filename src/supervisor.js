// 独立 supervisor：detached 运行，拥有 agent 全生命周期。
// 派发进程/终端/MCP 死了都不影响收尾——结果落盘 status.json 供对账。
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const logFd = fs.openSync(job.logPath, 'a');
const proc = spawn(job.cmd, job.args, {
  cwd: job.cwd,
  detached: true, // 独立进程组：超时可整树击杀，Ctrl+C 不误杀
  stdio: ['ignore', logFd, logFd],
});
fs.writeFileSync(job.pidFile, String(proc.pid));

let settled = false;
const finish = (status, extra = {}) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  try {
    process.kill(-proc.pid, 'SIGKILL'); // 进程组击杀（含孙进程）
  } catch {
    /* 已退出 */
  }
  fs.writeFileSync(job.statusFile, JSON.stringify({ status, pid: proc.pid, ...extra }));
  try {
    fs.closeSync(logFd);
  } catch {
    /* 忽略 */
  }
};

const timer = setTimeout(() => finish('timeout'), job.timeoutMs);
proc.on('error', (e) => finish('rejected', { lastError: String(e.message || e) }));
proc.on('exit', (code) => {
  if (code === 0) finish('done');
  else finish('rejected', { lastError: `exit code ${code}` });
});
