import { execFile } from 'node:child_process';
import { getAdapter } from './adapters/index.js';

export function openTask(task) {
  const app = getAdapter(task.agent).appNames[0];
  const args = ['-a', app, task.workspace];
  if (process.env.CCU_DRY_OPEN === '1') {
    console.log(`open -a ${JSON.stringify(app)} ${JSON.stringify(task.workspace)}`);
    return;
  }
  execFile('open', args);
}
