import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkTmpDir } from './helpers.ts';

beforeEach(() => {
  process.env.CCU_HOME = mkTmpDir('ccu-home-');
});

const { createTask, getTask, updateTask, taskDir } = await import('../src/store.ts');
const { dispatch, dispatchFeedback, status, readLog, waitForTask, wrapCommand } = await import('../src/runner.ts');
const { getChannel, log: chLog } = await import('../src/channel.ts');
const { registerAdapter } = await import('../src/adapters/index.ts');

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
  const repo = mkTmpDir('ccu-plain-');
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

test('test_timeout_kills_process_tree', async () => {
  // I4：超时必须杀整个进程树（vr 包裹时 agent 是孙进程）
  const TREE_SCRIPT =
    "const {spawn}=require('child_process');const fs=require('fs');" +
    "const c=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore'});" +
    "fs.writeFileSync('grand.pid',String(c.pid));setTimeout(()=>{},60000)";
  registerAdapter(fakeAdapter('fake-tree', TREE_SCRIPT));
  const task = mkTask('fake-tree', { timeoutMs: 800 });
  await dispatch(task);
  const got = await waitForTask(task.id, 10000);
  assert.equal(got.status, 'timeout');
  const grandPid = Number(fs.readFileSync(path.join(got.workspace, 'grand.pid'), 'utf8'));
  await new Promise((r) => setTimeout(r, 200));
  assert.throws(() => process.kill(grandPid, 0), '孙进程必须被杀');
});

test('test_stale_running_settles_via_reconcile', async () => {
  // I6：派发进程死了留下僵尸 running 记录 → status() 必须对账收尾
  const task = mkTask('fake-ok');
  updateTask(task.id, { status: 'running', pid: 999999999 });
  const s = status(getTask(task.id));
  assert.notEqual(s.status, 'running', '死进程的 running 必须被对账收尾');
});

test('test_dispatch_returns_before_completion', async () => {
  // I7：dispatch 必须即刻返回，不等 agent 干完
  registerAdapter(fakeAdapter('fake-slow', "setTimeout(()=>{},1500)"));
  const task = mkTask('fake-slow');
  const t0 = Date.now();
  await dispatch(task);
  assert.ok(Date.now() - t0 < 800, `dispatch 应即刻返回，实际 ${Date.now() - t0}ms`);
  assert.equal(getTask(task.id).status, 'running');
  const done = await waitForTask(task.id, 10000);
  assert.equal(done.status, 'done');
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

test('test_feedback_refuses_while_running', async () => {
  registerAdapter(fakeAdapter('fake-slow2', 'setTimeout(()=>{},800)'));
  const task = mkTask('fake-slow2');
  await dispatch(task);
  await assert.rejects(() => dispatchFeedback(getTask(task.id), '运行中打回'));
  assert.equal(getTask(task.id).round, 0);
  await waitForTask(task.id, 10000);
});

test('test_feedback_increments_round_and_reruns', async () => {
  const task = mkTask('fake-ok');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  const after = await dispatchFeedback(getTask(task.id), '要求2 未实现：按钮无 loading 态，请补');
  assert.equal(after.round, 1);
  assert.equal(after.status, 'done', '通道内追问完成后应落 done');
  const ch = getChannel(after.channelId);
  assert.equal(ch.turns.length, 2, '打回应是同一通道的第 2 轮，不是新开会话');
  assert.ok(chLog(ch.id).includes('要求2 未实现'), 'transcript 应含追问内容');
});

test('test_feedback_escalates_after_max_rounds', async () => {
  const task = mkTask('fake-ok');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { round: 2 });
  const got = await dispatchFeedback(getTask(task.id), '第三次打回');
  assert.equal(got.status, 'escalated');
  assert.ok(!fs.existsSync(path.join(taskDir(task.id), 'run.log')));
});
