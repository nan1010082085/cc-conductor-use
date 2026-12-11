import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkTmpDir } from './helpers.ts';

beforeEach(() => {
  process.env.CCU_HOME = mkTmpDir('ccu-store-');
});

const base = {
  title: '把 UserCard 改成响应式',
  agent: 'cursor',
  repo: '/tmp/some-repo',
  requirements: ['375px 单列', '头像 48px'],
  acceptance: ['[功能] vitest 全过', '[UI] 与原图一致'],
  testCommand: 'npm test',
};

const { createTask, getTask, updateTask, listTasks, taskDir } = await import('../src/store.ts');
const { acceptTask } = await import('../src/accept.ts');

test('test_create_task_persists_meta', () => {
  const task = createTask(base);
  const got = getTask(task.id);
  assert.equal(got.title, base.title);
  assert.equal(got.agent, base.agent);
  assert.deepEqual(got.requirements, base.requirements);
  assert.deepEqual(got.acceptance, base.acceptance);
  assert.equal(got.testCommand, base.testCommand);
  assert.equal(got.status, 'created');
  assert.equal(got.round, 0);
  assert.equal(got.maxRounds, 2);
  assert.ok(fs.existsSync(path.join(taskDir(task.id), 'meta.json')));
});

test('test_create_task_rejects_empty_acceptance', () => {
  assert.throws(() => createTask({ ...base, acceptance: [] }));
});

test('test_update_task_patches_status_and_round', () => {
  const task = createTask(base);
  updateTask(task.id, { status: 'running', round: 1 });
  const got = getTask(task.id);
  assert.equal(got.status, 'running');
  assert.equal(got.round, 1);
});

test('test_list_tasks_filters_by_status', () => {
  createTask(base);
  const t2 = createTask(base);
  updateTask(t2.id, { status: 'running' });
  updateTask(t2.id, { status: 'done' });
  const done = listTasks({ status: 'done' });
  assert.equal(done.length, 1);
  assert.equal(done[0].id, t2.id);
});

test('test_update_task_refuses_to_change_contract_after_dispatch', () => {
  const task = createTask(base);
  // created 状态允许改契约
  updateTask(task.id, { acceptance: ['[UI] 新标准'] });
  assert.deepEqual(getTask(task.id).acceptance, ['[UI] 新标准']);
  // 派发后（非 created）契约锁死：requirements/acceptance/title/testCommand/previewCommand
  updateTask(task.id, { status: 'running' });
  assert.throws(() => updateTask(task.id, { requirements: ['偷改'] }));
  assert.throws(() => updateTask(task.id, { acceptance: ['偷改'] }));
  assert.throws(() => updateTask(task.id, { title: ['偷改'] }));
  assert.throws(() => updateTask(task.id, { testCommand: 'true' }));
  assert.throws(() => updateTask(task.id, { previewCommand: 'x' }));
});

test('test_status_transition_table', () => {
  const task = createTask(base);
  // created 不能直接 done/passed
  assert.throws(() => updateTask(task.id, { status: 'done' }));
  assert.throws(() => updateTask(task.id, { status: 'passed' }));
  // 正常流转
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  // passed 是终态
  assert.throws(() => updateTask(task.id, { status: 'running' }));
});

test('test_accept_only_from_done', () => {
  const task = createTask(base);
  assert.throws(() => acceptTask(task.id, 'x'), 'created 不可验收通过');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'timeout' });
  assert.throws(() => acceptTask(task.id, 'x'), 'timeout 不可验收通过');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  acceptTask(task.id, '双过');
  assert.equal(getTask(task.id).status, 'passed');
});
