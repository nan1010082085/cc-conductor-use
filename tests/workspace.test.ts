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
const { diffSummary, mergeTask, currentBranch, headSha } = await import('../src/workspace.ts');

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function mkRepo(): string {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-repo-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'init');
  return repo;
}

function mkTask(repo: string) {
  return createTask({ title: '测试任务', agent: 'codex', repo, requirements: ['r1'], acceptance: ['a1'], testCommand: 'true' });
}

// 调用方（Claude/git）负责建 worktree——ccu 只接收路径
function mkWorktree(repo: string, task: ReturnType<typeof mkTask>) {
  const workspace = path.join(repo, '.worktrees', task.id);
  const branch = `ccu/${task.id}`;
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-b', branch, workspace], { stdio: ['ignore', 'pipe', 'pipe'] });
  return updateTask(task.id, { workspace, branch, baseBranch: currentBranch(repo), baseSha: headSha(repo) });
}

test('test_ccu_does_not_create_worktrees', () => {
  // 职责边界：ccu 不主动建 worktree/分支——git 管理由调用方负责
  const repo = mkRepo();
  const task = mkTask(repo);
  assert.ok(!fs.existsSync(path.join(repo, '.worktrees')), 'ccu 不得创建 worktree 目录');
  assert.ok(!git(repo, 'branch', '--list').includes('ccu/'), 'ccu 不得创建分支');
});

test('test_diff_summary_shows_stat', () => {
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'b.txt'), 'new file');
  git(task.workspace!, 'add', '-A');
  git(task.workspace!, 'commit', '-m', 'add b');
  assert.ok(diffSummary(task).includes('b.txt'));
});

test('test_diff_summary_includes_uncommitted_and_untracked', () => {
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'a.txt'), 'changed, not committed');
  fs.writeFileSync(path.join(task.workspace!, 'new-untracked.txt'), 'x');
  const s = diffSummary(task);
  assert.ok(s.includes('a.txt'), `应含已改未提交的 a.txt，实际: ${s}`);
  assert.ok(s.includes('new-untracked.txt'), `应含未跟踪文件，实际: ${s}`);
});

test('test_merge_task_merges_into_base_branch', () => {
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'b.txt'), 'merged!');
  git(task.workspace!, 'add', '-A');
  git(task.workspace!, 'commit', '-m', 'add b');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  mergeTask(getTask(task.id));
  assert.ok(git(repo, 'log', '--oneline').includes('add b'));
  assert.equal(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'merged!');
});

test('test_merge_refuses_before_accept', () => {
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  assert.throws(() => mergeTask(task));
});

test('test_merge_conflict_aborts_cleanly', () => {
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'f.txt'), 'branch version');
  git(task.workspace!, 'add', '-A');
  git(task.workspace!, 'commit', '-m', 'branch edit');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'main version');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'main edit');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  assert.throws(() => mergeTask(getTask(task.id)));
  assert.ok(!fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')), '不得残留 MERGE_HEAD');
  assert.ok(!fs.readFileSync(path.join(repo, 'f.txt'), 'utf8').includes('<<<<<<<'), '不得残留冲突标记');
});

test('test_merge_seals_uncommitted_work', () => {
  // 真实 agent 不 commit：merge 前把工作区未提交/未跟踪改动封存进分支
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'uncommitted.js'), 'module.exports = 1');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  mergeTask(getTask(task.id));
  assert.equal(fs.readFileSync(path.join(repo, 'uncommitted.js'), 'utf8'), 'module.exports = 1');
});

test('test_merge_target_pinned_at_dispatch', () => {
  const repo = mkRepo();
  const task = mkWorktree(repo, mkTask(repo));
  fs.writeFileSync(path.join(task.workspace!, 'b.txt'), 'merged!');
  git(task.workspace!, 'add', '-A');
  git(task.workspace!, 'commit', '-m', 'add b');
  // 用户切到别的分支后才合并——必须仍合回派发时记录的 base
  git(repo, 'checkout', '-b', 'wip');
  updateTask(task.id, { status: 'running' });
  updateTask(task.id, { status: 'done' });
  updateTask(task.id, { status: 'passed' });
  mergeTask(getTask(task.id));
  assert.ok(git(repo, 'log', 'main', '--oneline').includes('add b'), '改动应落在 main');
  assert.ok(!git(repo, 'log', 'wip', '--oneline').includes('add b'), '不应落在 wip');
});
