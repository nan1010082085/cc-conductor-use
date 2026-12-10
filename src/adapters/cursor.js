import fs from 'node:fs';
import { registerAdapter } from './registry.js';

const adapter = {
  name: 'cursor',
  appNames: ['Cursor'],
  supportsVr: false,
  buildCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-10）：cursor-agent -p <prompt>（--print 无人值守）
    return { cmd: 'cursor-agent', args: ['-p', prompt], timeoutMs: task.timeoutMs };
  },
};

registerAdapter(adapter);
export default adapter;
