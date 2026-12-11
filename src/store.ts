import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export type TaskStatus = 'created' | 'running' | 'done' | 'passed' | 'rejected' | 'timeout' | 'escalated';

export interface Task {
  id: string;
  title: string;
  agent: string;
  repo: string;
  workspace: string | null;
  branch: string | null;
  baseBranch: string | null;
  baseSha: string | null;
  requirements: string[];
  acceptance: string[];
  testCommand: string;
  previewCommand: string | null;
  status: TaskStatus;
  round: number;
  maxRounds: number;
  createdAt: string;
  timeoutMs: number;
  /** 扩展字段：feedbackHistory / verdict / lastError / pid 等 */
  [key: string]: unknown;
}

export interface CreateTaskInput {
  title: string;
  agent?: string;
  repo: string;
  requirements?: string[];
  acceptance: string[];
  testCommand: string;
  previewCommand?: string | null;
  timeoutMs?: number;
  maxRounds?: number;
  workspace?: string | null;
}

const CONTRACT_FIELDS: (keyof Task)[] = ['requirements', 'acceptance', 'title', 'testCommand', 'previewCommand', 'workspace', 'branch', 'baseBranch', 'baseSha'];

const TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  created: ['running', 'escalated'],
  running: ['done', 'rejected', 'timeout', 'escalated'],
  done: ['passed', 'rejected', 'running', 'escalated'],
  rejected: ['running', 'escalated'],
  timeout: ['running', 'escalated'],
  passed: [],
  escalated: [],
};

export function ccuHome(): string {
  return process.env.CCU_HOME || path.join(os.homedir(), '.ccu');
}

export function newTaskId(): string {
  const ymd = new Date().toISOString().slice(0, 10);
  return `${ymd}-${crypto.randomBytes(3).toString('hex')}`;
}

export function taskDir(id: string): string {
  return path.join(ccuHome(), 'tasks', id);
}

function metaPath(id: string): string {
  return path.join(taskDir(id), 'meta.json');
}

function writeMeta(task: Task): Task {
  fs.mkdirSync(taskDir(task.id), { recursive: true });
  fs.writeFileSync(metaPath(task.id), JSON.stringify(task, null, 2), 'utf8');
  return task;
}

export function createTask(input: CreateTaskInput): Task {
  const { title, agent = 'codex', repo, requirements = [], acceptance, testCommand, previewCommand = null, timeoutMs = 1800000, maxRounds = 2, workspace = null } = input;
  if (!title || !String(title).trim()) throw new Error('title must be non-empty');
  if (!Array.isArray(acceptance) || acceptance.length === 0) throw new Error('acceptance must be a non-empty array');
  const task: Task = {
    id: newTaskId(),
    title,
    agent,
    repo,
    workspace,
    branch: null,
    baseBranch: null,
    baseSha: null,
    requirements,
    acceptance,
    testCommand,
    previewCommand,
    status: 'created',
    round: 0,
    maxRounds,
    createdAt: new Date().toISOString(),
    timeoutMs,
  };
  return writeMeta(task);
}

export function getTask(id: string): Task {
  const p = metaPath(id);
  if (!fs.existsSync(p)) throw new Error(`task not found: ${id}`);
  return JSON.parse(fs.readFileSync(p, 'utf8')) as Task;
}

export function updateTask(id: string, patch: Partial<Task>): Task {
  const task = getTask(id);
  const contractChanged = CONTRACT_FIELDS.some((f) => f in patch && JSON.stringify(patch[f]) !== JSON.stringify(task[f]));
  if (contractChanged && task.status !== 'created') {
    throw new Error('task contract (requirements/acceptance/title/testCommand/previewCommand/workspace/branch/baseBranch) is immutable after dispatch');
  }
  if ('status' in patch && patch.status !== task.status) {
    const next = patch.status as TaskStatus;
    const allowed = TRANSITIONS[task.status] || [];
    if (!allowed.includes(next)) {
      throw new Error(`illegal transition: ${task.status} → ${next}`);
    }
  }
  return writeMeta({ ...task, ...patch });
}

export function listTasks(filter: { status?: TaskStatus } = {}): Task[] {
  const root = path.join(ccuHome(), 'tasks');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .map((id) => {
      try {
        return getTask(id);
      } catch {
        return null;
      }
    })
    .filter((t): t is Task => t !== null)
    .filter((t) => (filter.status ? t.status === filter.status : true));
}
