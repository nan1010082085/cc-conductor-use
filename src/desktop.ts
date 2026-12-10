import { execFile } from 'node:child_process';
import type { Task } from './store.ts';
import { getAdapter } from './adapters/index.ts';

export function openTask(task: Task): void {
  const app = getAdapter(task.agent).appNames[0];
  const args = ['-a', app, task.workspace!];
  if (process.env.CCU_DRY_OPEN === '1') {
    console.log(`open -a ${JSON.stringify(app)} ${JSON.stringify(task.workspace)}`);
    return;
  }
  execFile('open', args);
}
