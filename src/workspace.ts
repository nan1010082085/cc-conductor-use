import { execFileSync } from 'node:child_process';
import type { Task } from './store.ts';

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function currentBranch(dir: string): string | null {
  try {
    return git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  } catch {
    return null;
  }
}

export function headSha(dir: string): string | null {
  try {
    return git(dir, 'rev-parse', 'HEAD').trim();
  } catch {
    return null;
  }
}

export function resolveBaseBranch(repo: string): string {
  try {
    return git(repo, 'symbolic-ref', '--short', 'HEAD').trim();
  } catch {
    return 'main';
  }
}

// 职责边界（2026-12-11 用户定）：worktree/分支是 git 管理，由调用方（Claude/用户）
// 用 git 创建好再把路径传入；ccu 只在给定工作区内派发、监控、验收。
// 不提供 createWorkspace/cleanupWorkspace。

export function diffSummary(task: Task): string {
  if (!task.workspace || !currentBranch(task.workspace)) return '';
  const base = task.baseSha || task.baseBranch || resolveBaseBranch(task.repo);
  let out = '';
  // 任务改动 = 派发快照（baseSha）到当前工作树：含任务内 commit + 未提交 + 未跟踪
  try {
    out += git(task.workspace, 'diff', base, '--stat');
  } catch {
    /* 非 git 工作区 */
  }
  // 未跟踪文件（agent 常新建文件不 add）
  try {
    const st = git(task.workspace, 'status', '--porcelain').trim();
    if (st) out += `\n[未跟踪/未提交]\n${st}\n`;
  } catch {
    /* 忽略 */
  }
  return out;
}

export function mergeTask(task: Task): void {
  if (task.status !== 'passed') {
    throw new Error(`merge refused: task ${task.id} status is '${task.status}', only 'passed' can merge`);
  }
  if (!task.branch) {
    throw new Error(`merge refused: task ${task.id} has no branch (non-git workspace)`);
  }
  const base = task.baseBranch || resolveBaseBranch(task.repo);
  try {
    // 封存：真实 agent 常不 commit——合并前把工作区未提交/未跟踪改动收进分支
    try {
      const dirty = git(task.workspace!, 'status', '--porcelain').trim();
      if (dirty) {
        git(task.workspace!, 'add', '-A');
        git(task.workspace!, '-c', 'user.email=ccu@local', '-c', 'user.name=ccu', 'commit', '-m', `ccu: seal task ${task.id}`);
      }
    } catch {
      /* 工作区非 git 或无可提交 */
    }
    if (git(task.repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim() !== base) {
      git(task.repo, 'checkout', base);
    }
    git(task.repo, 'merge', task.branch);
  } catch (e) {
    // 冲突/失败必须自愈：abort 半合并状态，不留烂摊子给用户仓库
    try {
      git(task.repo, 'merge', '--abort');
    } catch {
      /* 无合并可中止 */
    }
    const err = e as { stderr?: string; message?: string };
    throw new Error(`merge failed for ${task.id}（已自动 abort，仓库干净）: ${err.stderr || err.message}`);
  }
}
