import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Task } from './store.ts';
import { getTask, updateTask, taskDir } from './store.ts';
import { diffSummary } from './workspace.ts';
import { dispatchFeedback } from './runner.ts';

export interface TestResult {
  ok: boolean;
  exitCode: number;
  tail: string;
}

export function runTests(task: Task): TestResult {
  if (!task.testCommand) return { ok: true, exitCode: 0, tail: '(no testCommand)' };
  const r = spawnSync(task.testCommand, {
    shell: true,
    cwd: task.workspace ?? undefined,
    encoding: 'utf8',
    timeout: task.timeoutMs || 600000,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
    return { ok: false, exitCode: -1, tail: (out + `\n[testCommand timeout after ${task.timeoutMs || 600000}ms]`).slice(-2000) };
  }
  return { ok: r.status === 0, exitCode: r.status ?? -1, tail: out.slice(-2000) };
}

export function report(task: Task): string {
  const t = runTests(task);
  const diff = diffSummary(task);
  const uiItems = task.acceptance.filter((a) => a.trim().startsWith('[UI]'));
  const fnItems = task.acceptance.filter((a) => !a.trim().startsWith('[UI]'));
  const evidenceDir = path.join(taskDir(task.id), 'evidence');
  const shots = fs.existsSync(evidenceDir) ? fs.readdirSync(evidenceDir) : [];

  const lines: string[] = [];
  lines.push(`─── 验收报告 round ${task.round} ───`);
  lines.push('');
  lines.push(`[测试] ${task.testCommand || '(无)'} → exit ${t.exitCode} ${t.ok ? '✅' : '❌'}`);
  if (t.tail) lines.push(t.tail);
  lines.push('');
  lines.push('[改动]');
  lines.push(diff.trim() ? diff.trim() : '⚠ 无改动');
  lines.push('');
  lines.push('## 要求（核对清单）');
  task.requirements.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  lines.push('');
  lines.push('## 验收标准');
  lines.push('');
  lines.push('### 功能验收');
  fnItems.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
  lines.push('');
  lines.push('### 界面验收（需截图核对）');
  if (uiItems.length === 0) {
    lines.push('(无 [UI] 条目)');
  } else {
    uiItems.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
    lines.push('');
    lines.push(`证据截图（evidence/）：${shots.length ? shots.join('、') : '（待截图）'}`);
  }
  lines.push('');
  const s = lines.join('\n');
  fs.mkdirSync(taskDir(task.id), { recursive: true });
  fs.writeFileSync(path.join(taskDir(task.id), 'result.md'), s, 'utf8');
  return s;
}

export function acceptTask(id: string, note: string): Task {
  return updateTask(id, { status: 'passed', verdict: note });
}

export function rejectTask(id: string, message: string): Promise<Task> {
  return dispatchFeedback(getTask(id), message);
}
