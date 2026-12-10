import fs from 'node:fs';
import { registerAdapter, type Adapter } from './registry.ts';

const adapter: Adapter = {
  name: 'codex',
  appNames: ['ChatGPT'],
  supportsVr: true,
  buildCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-10）：codex exec [PROMPT]，prompt 走位置参数
    return { cmd: 'codex', args: ['exec', prompt], timeoutMs: task.timeoutMs };
  },
};

registerAdapter(adapter);
export default adapter;
