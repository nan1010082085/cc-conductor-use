import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { updateTask } from './store.js';

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function isGitRepo(dir) {
  try {
    git(dir, 'rev-parse', '--is-inside-work-tree');
    return true;
  } catch {
    return false;
  }
}

export function resolveBaseBranch(repo) {
  try {
    return git(repo, 'symbolic-ref', '--short', 'HEAD').trim();
  } catch {
    return 'main';
  }
}

export function createWorkspace(task) {
  const repo = task.repo.replace(/\/+$/, '');
  if (!isGitRepo(repo)) {
    return updateTask(task.id, { workspace: repo, branch: null });
  }
  const branch = `ccu/${task.id}`;
  const workspace = `${repo}-worktrees/${task.id}`;
  git(repo, 'branch', branch);
  git(repo, 'worktree', 'add', workspace, branch);
  return updateTask(task.id, { workspace, branch });
}

export function cleanupWorkspace(task) {
  if (!task.branch || !task.workspace) return;
  try {
    git(task.repo, 'worktree', 'remove', task.workspace);
  } catch {
    /* 失败不抛 */
  }
  try {
    git(task.repo, 'branch', '-D', task.branch);
  } catch {
    /* 失败不抛 */
  }
}

export function diffSummary(task) {
  if (!task.branch) return '';
  const base = resolveBaseBranch(task.repo);
  try {
    return git(task.repo, 'diff', `${base}...${task.branch}`, '--stat');
  } catch {
    return '';
  }
}

export function mergeTask(task) {
  if (task.status !== 'passed') {
    throw new Error(`merge refused: task ${task.id} status is '${task.status}', only 'passed' can merge`);
  }
  if (!task.branch) {
    throw new Error(`merge refused: task ${task.id} has no branch (non-git workspace)`);
  }
  const base = resolveBaseBranch(task.repo);
  try {
    if (git(task.repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim() !== base) {
      git(task.repo, 'checkout', base);
    }
    git(task.repo, 'merge', task.branch);
  } catch (e) {
    throw new Error(`merge failed for ${task.id}: ${e.stderr || e.message}`);
  }
}
