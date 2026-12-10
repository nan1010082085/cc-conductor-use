import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

beforeEach(() => {
  process.env.CCU_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-'));
});

const { createTask, getTask, taskDir } = await import('../src/store.ts');
const { dispatch, waitForTask } = await import('../src/runner.ts');
const { report, acceptTask, rejectTask } = await import('../src/accept.ts');
const { mergeTask, createWorkspace } = await import('../src/workspace.ts');
const { registerAdapter } = await import('../src/adapters/index.ts');

const CHANGE_SCRIPT =
  "const {execFileSync}=require('child_process');const fs=require('fs');" +
  "fs.writeFileSync('e2e.txt','ok');execFileSync('git',['add','-A']);" +
  "execFileSync('git',['-c','user.email=t@t','-c','user.name=t','commit','-m','e2e change']);" +
  "console.log('changed')";

registerAdapter({
  name: 'fake-change',
  appNames: ['Fake'],
  supportsVr: false,
  buildCommand: () => ({ cmd: process.execPath, args: ['-e', CHANGE_SCRIPT], timeoutMs: 5000 }),
});
registerAdapter({
  name: 'fake-nochange',
  appNames: ['Fake'],
  supportsVr: false,
  buildCommand: () => ({ cmd: process.execPath, args: ['-e', "console.log('nothing')"], timeoutMs: 5000 }),
});

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function mkGitRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-repo-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'init');
  return repo;
}

function mkTask(repo, agent) {
  return createTask({
    title: 'e2e 任务',
    agent,
    repo,
    requirements: ['要求1'],
    acceptance: ['[功能] 改动生效'],
    testCommand: 'true',
    timeoutMs: 5000,
  });
}

test('test_e2e_dispatch_accept_flow', async () => {
  const repo = mkGitRepo();
  const task = mkTask(repo, 'fake-change');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  const t = getTask(task.id);
  assert.equal(t.status, 'done');
  const s = report(t);
  assert.ok(s.includes('e2e.txt'), `报告应含 e2e.txt，实际: ${s}`);
  acceptTask(task.id, '功能+界面双过');
  assert.equal(getTask(task.id).status, 'passed');
  mergeTask(getTask(task.id));
  assert.ok(git(repo, 'log', '--oneline').includes('e2e change'));
  assert.equal(fs.readFileSync(path.join(repo, 'e2e.txt'), 'utf8'), 'ok');
});

test('test_e2e_reject_roundtrip', async () => {
  const repo = mkGitRepo();
  const task = mkTask(repo, 'fake-nochange');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  const t = getTask(task.id);
  assert.ok(report(t).includes('⚠ 无改动'));
  await rejectTask(task.id, '验收1 未达标：没有产生任何改动');
  await waitForTask(task.id, 10000);
  assert.equal(getTask(task.id).round, 1);
  assert.ok(fs.readFileSync(path.join(taskDir(task.id), 'prompt.md'), 'utf8').includes('验收1 未达标'));
});

test('test_e2e_uncommitted_work_is_visible', async () => {
  // C1 回归网：agent 改了文件但不 commit（claude -p/cursor-agent/dsh 的真实行为），
  // 验收报告必须看得到改动，绝不能报"⚠ 无改动"
  registerAdapter({
    name: 'fake-edit-no-commit',
    appNames: ['Fake'],
    supportsVr: false,
    buildCommand: () => ({
      cmd: process.execPath,
      args: ['-e', "require('fs').writeFileSync('edited.js','ok');console.log('edited')"],
      timeoutMs: 5000,
    }),
  });
  const repo = mkGitRepo();
  const task = mkTask(repo, 'fake-edit-no-commit');
  await dispatch(task);
  await waitForTask(task.id, 10000);
  const s = report(getTask(task.id));
  assert.ok(s.includes('edited.js'), `报告应含 edited.js，实际: ${s}`);
  assert.ok(!s.includes('⚠ 无改动'), '未提交的真实改动不得报无改动');
});
