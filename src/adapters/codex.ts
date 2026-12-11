import fs from 'node:fs';
import { registerAdapter, type Adapter } from './registry.ts';

const adapter: Adapter = {
  name: 'codex',
  appNames: ['ChatGPT'],
  supportsVr: true,
  buildCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-10）：codex exec [PROMPT]；--approve-for-me=workspace-write 沙箱内自动审批（0.175.0 实名，旧版叫 --full-auto）（exec 不响应人工审批）
    return { cmd: 'codex', args: ['exec', '--approve-for-me', prompt], timeoutMs: task.timeoutMs };
  },
  buildFollowUpCommand(task, promptPath) {
    const prompt = fs.readFileSync(promptPath, 'utf8');
    // 校准（2026-12-11）：codex exec resume --last [PROMPT]（续最近会话）
    return { cmd: 'codex', args: ['exec', '--approve-for-me', 'resume', '--last', prompt], timeoutMs: task.timeoutMs };
  },
};

registerAdapter(adapter);
export default adapter;
