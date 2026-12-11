import fs from 'node:fs';
import { registerAdapter, type Adapter } from './registry.ts';

const adapter: Adapter = {
  name: 'claude',
  appNames: ['Claude'],
  supportsVr: true,
  buildCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-10）：claude -p <prompt>；--permission-mode acceptEdits + --allowedTools 放行（非交互不卡权限）
    return { cmd: 'claude', args: ['-p', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', prompt], timeoutMs: task.timeoutMs };
  },
  buildFollowUpCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-11）：claude -p --continue（续最近会话）
    return { cmd: 'claude', args: ['-p', '--continue', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', prompt], timeoutMs: task.timeoutMs };
  },
};

registerAdapter(adapter);
export default adapter;
