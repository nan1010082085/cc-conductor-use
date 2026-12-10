import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

beforeEach(() => {
  process.env.CCU_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-'));
});

const { createTask, getTask, updateTask, taskDir } = await import('../src/store.js');
const { dispatch, dispatchFeedback, status, readLog, waitForTask, wrapCommand } = await import('../src/runner.js');
const { registerAdapter } = await import('../src/adapters/index.js');

const OK_SCRIPT = "const fs=require('fs');fs.writeFileSync('ran.txt','ok');console.log('fake done');setTimeout(()=>{},100)";

function fakeAdapter(name, script, opts = {}) {
  return {
    name,
    appNames: ['Fake'],
    supportsVr: opts.supportsVr ?? false,
    buildCommand(task) {
      return { cmd: process.execPath, args: ['-e', script], timeoutMs: task.timeoutMs };
    },
  };
}

registerAdapter(fakeAdapter('fake-ok', OK_SCRIPT));
registerAdapter(fakeAdapter('fake-fail', 'process.exit(1)'));
registerAdapter(fakeAdapter('fake-hang', 'setTimeout(()=>{},60000)'));

function mkTask(agent, over = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-plain-'));
  return createTask({
    title: '测试任务',
    agent,
    repo,
    requirements: ['r1'],
    acceptance: ['a1'],
    testCommand: 'true',
    timeoutMs: 5000,
    ...over,
  });
}

test('test_dispatch_runs_and_completes', async () => {
  const task = mkTask('fake-ok');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  const got = getTask(task.id);
  assert.equal(got.status, 'done');
  assert.ok(fs.existsSync(path.join(got.workspace, 'ran.txt')));
  assert.ok(readLog(task.id).length > 0);
  assert.deepEqual(status(got), { status: 'done', round: 0, running: false });
});

test('test_dispatch_nonzero_exit_marks_rejected', async () => {
  const task = mkTask('fake-fail');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  assert.equal(getTask(task.id).status, 'rejected');
});

test('test_dispatch_timeout_kills_process', async () => {
  const task = mkTask('fake-hang', { timeoutMs: 500 });
  await dispatch(task);
  await waitForTask(task.id, 10000);
  const got = getTask(task.id);
  assert.equal(got.status, 'timeout');
  assert.throws(() => process.kill(got.pid, 0));
});

test('test_vr_wraps_when_refs_images', async () => {
  const task = mkTask('fake-ok');
  const refs = path.join(taskDir(task.id), 'refs');
  fs.mkdirSync(refs, { recursive: true });
  fs.writeFileSync(path.join(refs, '原图.png'), 'png');
  const wrapped = wrapCommand({ cmd: 'claude', args: ['-p', 'x'] }, task, { supportsVr: true });
  assert.equal(wrapped.cmd, 'vr');
  assert.deepEqual(wrapped.args, ['claude', '-p', 'x']);
  // 无图不包裹
  const noImg = mkTask('fake-ok');
  assert.equal(wrapCommand({ cmd: 'claude', args: ['-p', 'x'] }, noImg, { supportsVr: true }).cmd, 'claude');
  // supportsVr=false 不包裹
  assert.equal(wrapCommand({ cmd: 'cursor-agent', args: ['-p', 'x'] }, task, { supportsVr: false }).cmd, 'cursor-agent');
});

test('test_feedback_increments_round_and_reruns', async () => {
  const task = mkTask('fake-ok');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  await dispatchFeedback(getTask(task.id), '要求2 未实现：按钮无 loading 态，请补');
  await waitForTask(task.id, 10000);
  const got = getTask(task.id);
  assert.equal(got.round, 1);
  assert.ok(readLog(task.id).includes('fake done'));
  const prompt = fs.readFileSync(path.join(taskDir(task.id), 'prompt.md'), 'utf8');
  assert.ok(prompt.includes('要求2 未实现'));
});

test('test_feedback_escalates_after_max_rounds', async () => {
  const task = mkTask('fake-ok');
  updateTask(task.id, { round: 2, status: 'done' });
  const got = await dispatchFeedback(getTask(task.id), '第三次打回');
  assert.equal(got.status, 'escalated');
  assert.ok(!fs.existsSync(path.join(taskDir(task.id), 'run.log')));
});
