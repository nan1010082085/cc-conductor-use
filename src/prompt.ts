import type { Task } from './store.ts';

export function buildPrompt(task: Task, feedbackHistory: string[] = []): string {
  const lines: string[] = [];
  lines.push(`# 任务：${task.title}`);
  if (task.workspace) lines.push(`（工作区：${task.workspace}${task.branch ? `，分支：${task.branch}` : ''}）`);
  lines.push('');
  lines.push('## 要求');
  task.requirements.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  lines.push('');
  lines.push('## 验收标准');
  task.acceptance.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
  lines.push('');
  lines.push('## 验收方式');
  lines.push(`- 测试命令：${task.testCommand || '(无)'}`);
  if (task.previewCommand) lines.push(`- 预览命令：${task.previewCommand}`);
  lines.push('- 验收时会拿 git diff 与截图对照以上标准逐条核对');
  if (feedbackHistory.length > 0) {
    lines.push('');
    lines.push('## 返工意见（上一轮的问题，必须逐条修复）');
    feedbackHistory.forEach((f, i) => lines.push(`${i + 1}. ${f}`));
  }
  lines.push('');
  return lines.join('\n');
}
