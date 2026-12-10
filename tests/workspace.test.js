import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

beforeEach(() => {
  process.env.CCU_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-'));
});

const { createTask, getTask, updateTask } = await import('../src/store.js');
const { createWorkspace, cleanupWorkspace, diffSummary, mergeTask } = await import('../src/workspace.js');

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function mkRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-repo-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'init');
  return repo;
}

function mkTask(repo) {
  return createTask({ title: '测试任务', agent: 'codex', repo, requirements: ['r1'], acceptance: ['a1'], testCommand: 'true' });
}

test('test_create_workspace_makes_worktree_and_branch', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  assert.ok(git(repo, 'worktree', 'list').includes(task.workspace));
  assert.ok(git(repo, 'branch', '--list', `ccu/${task.id}`).trim().length > 0);
  assert.ok(task.workspace.endsWith(path.join(`${repo}-worktrees`, task.id)));
  assert.equal(task.branch, `ccu/${task.id}`);
  assert.equal(getTask(task.id).workspace, task.workspace);
});

test('test_parallel_worktrees_same_repo', () => {
  const repo = mkRepo();
  const t1 = createWorkspace(mkTask(repo));
  const t2 = createWorkspace(mkTask(repo));
  assert.notEqual(t1.workspace, t2.workspace);
  assert.ok(git(repo, 'worktree', 'list').includes(t1.workspace));
  assert.ok(git(repo, 'worktree', 'list').includes(t2.workspace));
});

test('test_non_git_repo_degrades_to_plain_dir', () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-plain-'));
  const task = createWorkspace(mkTask(plain));
  assert.equal(task.workspace, plain);
  assert.equal(task.branch, null);
});

test('test_cleanup_workspace_removes_worktree', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  cleanupWorkspace(task);
  assert.ok(!git(repo, 'worktree', 'list').includes(task.workspace));
});

test('test_diff_summary_shows_stat', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  fs.writeFileSync(path.join(task.workspace, 'b.txt'), 'new file');
  git(task.workspace, 'add', '-A');
  git(task.workspace, 'commit', '-m', 'add b');
  assert.ok(diffSummary(task).includes('b.txt'));
});

test('test_merge_task_merges_into_base_branch', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  fs.writeFileSync(path.join(task.workspace, 'b.txt'), 'merged!');
  git(task.workspace, 'add', '-A');
  git(task.workspace, 'commit', '-m', 'add b');
  updateTask(task.id, { status: 'passed' });
  mergeTask(getTask(task.id));
  assert.ok(git(repo, 'log', '--oneline').includes('add b'));
  assert.equal(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'merged!');
});

test('test_merge_refuses_before_accept', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  assert.throws(() => mergeTask(task));
});
