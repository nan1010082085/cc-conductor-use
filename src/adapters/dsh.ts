import fs from 'node:fs';
import { registerAdapter, type Adapter } from './registry.ts';

const adapter: Adapter = {
  name: 'dsh',
  appNames: ['DeepSeek Harness'],
  supportsVr: false,
  buildCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-10）：dsh headless <prompt>（answer one task, print, exit）
    return { cmd: 'dsh', args: ['headless', prompt], timeoutMs: task.timeoutMs };
  },
};

registerAdapter(adapter);
export default adapter;
