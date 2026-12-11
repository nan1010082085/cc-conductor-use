import fs from 'node:fs';
import { registerAdapter, type Adapter } from './registry.ts';

const adapter: Adapter = {
  name: 'cursor',
  appNames: ['Cursor'],
  supportsVr: false,
  buildCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-10）：cursor-agent -p <prompt>；--trust=信任工作区 --force=自动放行命令
    return { cmd: 'cursor-agent', args: ['-p', '--trust', '--force', prompt], timeoutMs: task.timeoutMs };
  },
  buildFollowUpCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-11）：cursor-agent --continue（续最近会话）
    return { cmd: 'cursor-agent', args: ['-p', '--trust', '--force', '--continue', prompt], timeoutMs: task.timeoutMs };
  },
};

registerAdapter(adapter);
export default adapter;
