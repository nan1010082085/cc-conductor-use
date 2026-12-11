// 可见工作：把 agent 跑进真实 Terminal 窗口（输入输出肉眼可见），
// 同时 tee 落日志保证通道可读——"agent 在工作"而不是"被看日志"。
import { execFileSync } from 'node:child_process';

export function launchVisible(cmd: string, args: string[], opts: { cwd: string; logPath: string }): void {
  const esc = (s: string) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const quoted = [cmd, ...args].map(esc).join(' ');
  const shell = `cd ${esc(opts.cwd)} && ${quoted} 2>&1 | tee -a ${esc(opts.logPath)}; echo "CCU_EXIT_$?" >> ${esc(opts.logPath)}`;
  const script = `tell application "Terminal"\nactivate\ndo script ${JSON.stringify(shell)}\nend tell`;
  execFileSync('osascript', ['-e', script]);
}
