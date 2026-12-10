import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

beforeEach(() => {
  process.env.CCU_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-'));
});

const { createTask, getTask, updateTask } = await import('../src/store.ts');
const { createWorkspace, cleanupWorkspace, diffSummary, mergeTask } = await import('../src/workspace.ts');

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

test('test_diff_summary_includes_uncommitted_and_untracked', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  // 已跟踪文件改了但不提交（多数 agent 的真实行为）
  fs.writeFileSync(path.join(task.workspace, 'a.txt'), 'changed, not committed');
  // 全新文件未跟踪
  fs.writeFileSync(path.join(task.workspace, 'new-untracked.txt'), 'x');
  const s = diffSummary(task);
  assert.ok(s.includes('a.txt'), `应含已改未提交的 a.txt，实际: ${s}`);
  assert.ok(s.includes('new-untracked.txt'), `应含未跟踪文件，实际: ${s}`);
});

test('test_merge_task_merges_into_base_branch', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  fs.writeFileSync(path.join(task.workspace, 'b.txt'), 'merged!');
  git(task.workspace, 'add', '-A');
  git(task.workspace, 'commit', '-m', 'add b');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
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

test('test_merge_conflict_aborts_cleanly', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  // 分支改 f.txt
  fs.writeFileSync(path.join(task.workspace, 'f.txt'), 'branch version');
  git(task.workspace, 'add', '-A');
  git(task.workspace, 'commit', '-m', 'branch edit');
  // 主分支也改 f.txt → 冲突
  fs.writeFileSync(path.join(repo, 'f.txt'), 'main version');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'main edit');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  assert.throws(() => mergeTask(getTask(task.id)));
  // 冲突后必须自动 abort：仓库不能停在半合并状态
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')), '不得残留 MERGE_HEAD');
  assert.ok(!fs.readFileSync(path.join(repo, 'f.txt'), 'utf8').includes('<<<<<<<'), '不得残留冲突标记');
});

test('test_merge_seals_uncommitted_work', () => {
  // 真实 agent 不 commit（真实冒烟实证）：merge 前必须把工作区未提交/未跟踪改动封存进分支
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'uncommitted.js'), 'module.exports = 1');
  fs.writeFileSync(path.join(task.workspace, 'a.txt'), 'edited without commit');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  mergeTask(getTask(task.id));
  assert.equal(fs.readFileSync(path.join(repo, 'uncommitted.js'), 'utf8'), 'module.exports = 1');
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'edited without commit');
});

test('test_merge_target_pinned_at_workspace_creation', () => {
  const repo = mkRepo();
  const task = createWorkspace(mkTask(repo));
  fs.writeFileSync(path.join(task.workspace, 'b.txt'), 'merged!');
  git(task.workspace, 'add', '-A');
  git(task.workspace, 'commit', '-m', 'add b');
  // 用户切到别的分支后才合并——必须仍合回创建时的 base（main）
  git(repo, 'checkout', '-b', 'wip');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  mergeTask(getTask(task.id));
  assert.ok(git(repo, 'log', 'main', '--oneline').includes('add b'), '改动应落在 main');
  assert.ok(!git(repo, 'log', 'wip', '--oneline').includes('add b'), '不应落在 wip');
});
