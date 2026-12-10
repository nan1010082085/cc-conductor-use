import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

beforeEach(() => {
  process.env.CCU_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-'));
});

const { handleTool } = await import('../src/mcp.js');
const { listTasks, getTask } = await import('../src/store.js');
const { waitForTask } = await import('../src/runner.js');
const { registerAdapter } = await import('../src/adapters/index.js');

registerAdapter({
  name: 'fake-ok',
  appNames: ['Fake'],
  supportsVr: false,
  buildCommand: () => ({
    cmd: process.execPath,
    args: ['-e', "console.log('fake');setTimeout(()=>{},50)"],
    timeoutMs: 5000,
  }),
});

function baseArgs(over = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-plain-'));
  return {
    agent: 'fake-ok',
    repo,
    title: '测试任务',
    requirements: ['要求1'],
    acceptance: ['验收1'],
    testCommand: 'true',
    ...over,
  };
}

test('test_dispatch_tool_creates_and_runs_task', async () => {
  const r = await handleTool('ccu_dispatch', baseArgs());
  assert.ok(!r.isError, JSON.stringify(r));
  const tasks = listTasks();
  assert.equal(tasks.length, 1);
  await waitForTask(tasks[0].id, 10000);
  assert.equal(getTask(tasks[0].id).status, 'done');
  assert.ok(r.content[0].text.includes(tasks[0].id));
});

test('test_rejects_empty_acceptance', async () => {
  const r = await handleTool('ccu_dispatch', baseArgs({ acceptance: [] }));
  assert.equal(r.isError, true);
  assert.equal(listTasks().length, 0);
});

test('test_feedback_tool_feeds_back', async () => {
  await handleTool('ccu_dispatch', baseArgs());
  const t = listTasks()[0];
  await waitForTask(t.id, 10000);
  const r = await handleTool('ccu_feedback', { id: t.id, message: '要求2 未实现' });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.equal(getTask(t.id).round, 1);
  await waitForTask(t.id, 10000);
});
