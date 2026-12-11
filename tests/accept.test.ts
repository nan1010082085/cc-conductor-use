import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

beforeEach(() => {
  process.env.CCU_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-'));
});

const { createTask, getTask, updateTask, taskDir } = await import('../src/store.ts');
const { runTests, report, acceptTask, rejectTask } = await import('../src/accept.ts');
const { dispatch, waitForTask } = await import('../src/runner.ts');
const { registerAdapter } = await import('../src/adapters/index.ts');

registerAdapter({
  name: 'fake-ok',
  appNames: ['Fake'],
  supportsVr: false,
  buildCommand: () => ({ cmd: process.execPath, args: ['-e', "console.log('fake');setTimeout(()=>{},50)"], timeoutMs: 5000 }),
});

function mkTask(over = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-plain-'));
  return createTask({
    title: '测试任务',
    agent: 'fake-ok',
    repo,
    requirements: ['375px 单列'],
    acceptance: ['[功能] vitest 全过', '[UI] 与原图一致'],
    testCommand: 'true',
    timeoutMs: 5000,
    ...over,
  });
}

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function mkGitTaskWithChange() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-repo-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'init');
  const task = createTask({
    title: '带改动的任务',
    agent: 'fake-ok',
    repo,
    requirements: ['375px 单列'],
    acceptance: ['[功能] vitest 全过', '[UI] 与原图一致'],
    testCommand: 'true',
    timeoutMs: 5000,
  });
  const { currentBranch, headSha } = workspaceModule;
  const workspace = path.join(repo, '.worktrees', task.id);
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-b', `ccu/${task.id}`, workspace], { stdio: ['ignore', 'pipe', 'pipe'] });
  const t = updateTask(task.id, { workspace, branch: `ccu/${task.id}`, baseBranch: currentBranch(repo), baseSha: headSha(repo) });
  fs.writeFileSync(path.join(t.workspace, 'b.txt'), 'new');
  git(t.workspace, 'add', '-A');
  git(t.workspace, 'commit', '-m', 'add b');
  return t;
}
const workspaceModule = await import('../src/workspace.ts');

test('test_run_tests_ok_and_fail', () => {
  const ok = runTests(mkTask({ testCommand: 'node -e "process.exit(0)"' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.exitCode, 0);
  assert.equal(typeof ok.tail, 'string');
  const bad = runTests(mkTask({ testCommand: 'exit 1' }));
  assert.equal(bad.ok, false);
  assert.equal(bad.exitCode, 1);
});

test('test_run_tests_timeout_is_failure_not_hang', () => {
  // I8：挂起的 testCommand 必须按 timeoutMs 超时判失败，不得卡死调用方
  const t0 = Date.now();
  const r = runTests(mkTask({ testCommand: 'sleep 60', timeoutMs: 500 }));
  assert.ok(Date.now() - t0 < 5000, '必须限时返回');
  assert.equal(r.ok, false);
  assert.ok(r.tail.includes('timeout') || r.tail.includes('超时'), `tail 应说明超时: ${r.tail}`);
});

test('test_report_includes_diff_and_requirements', () => {
  const t = mkGitTaskWithChange();
  const s = report(t);
  assert.ok(s.includes('b.txt'));
  assert.ok(s.includes('验收标准'));
  assert.ok(s.includes('375px 单列'));
  assert.ok(s.includes('[功能] vitest 全过'));
  assert.ok(s.includes('[UI] 与原图一致'));
});

test('test_accept_warns_on_empty_diff', () => {
  const t = mkTask();
  assert.ok(report(t).includes('⚠ 无改动'));
});

test('test_report_groups_ui_acceptance', () => {
  const t = mkTask();
  const ev = path.join(taskDir(t.id), 'evidence');
  fs.mkdirSync(ev, { recursive: true });
  fs.writeFileSync(path.join(ev, 'shot.png'), 'png');
  const s = report(t);
  assert.ok(s.includes('界面验收'));
  assert.ok(s.includes('功能验收'));
  assert.ok(s.includes('shot.png'));
});

test('test_reject_dispatches_feedback', async () => {
  const t = mkTask();
  await dispatch(t);
  await waitForTask(t.id, 10000);
  const after = await rejectTask(t.id, '要求2 未实现');
  assert.equal(after.round, 1);
  assert.equal(after.status, 'running');
  await waitForTask(t.id, 10000);
  assert.ok(fs.readFileSync(path.join(taskDir(t.id), 'prompt.md'), 'utf8').includes('要求2 未实现'));
});
