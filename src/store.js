import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const STATUSES = ['created', 'running', 'done', 'passed', 'rejected', 'timeout', 'escalated'];
const CONTRACT_FIELDS = ['requirements', 'acceptance', 'title', 'testCommand', 'previewCommand', 'workspace', 'branch', 'baseBranch'];
const TRANSITIONS = {
  created: ['running', 'escalated'],
  running: ['done', 'rejected', 'timeout', 'escalated'],
  done: ['passed', 'rejected', 'running', 'escalated'],
  rejected: ['running', 'escalated'],
  timeout: ['running', 'escalated'],
  passed: [],
  escalated: [],
};

export function ccuHome() {
  return process.env.CCU_HOME || path.join(os.homedir(), '.ccu');
}

export function newTaskId() {
  const ymd = new Date().toISOString().slice(0, 10);
  return `${ymd}-${crypto.randomBytes(3).toString('hex')}`;
}

export function taskDir(id) {
  return path.join(ccuHome(), 'tasks', id);
}

function metaPath(id) {
  return path.join(taskDir(id), 'meta.json');
}

function writeMeta(task) {
  fs.mkdirSync(taskDir(task.id), { recursive: true });
  fs.writeFileSync(metaPath(task.id), JSON.stringify(task, null, 2), 'utf8');
  return task;
}

export function createTask({ title, agent = 'codex', repo, requirements = [], acceptance, testCommand, previewCommand = null, timeoutMs = 1800000, maxRounds = 2 }) {
  if (!title || !String(title).trim()) throw new Error('title must be non-empty');
  if (!Array.isArray(acceptance) || acceptance.length === 0) throw new Error('acceptance must be a non-empty array');
  const task = {
    id: newTaskId(),
    title,
    agent,
    repo,
    workspace: null,
    branch: null,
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

export function getTask(id) {
  const p = metaPath(id);
  if (!fs.existsSync(p)) throw new Error(`task not found: ${id}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function updateTask(id, patch) {
  const task = getTask(id);
  const contractChanged = CONTRACT_FIELDS.some((f) => f in patch && JSON.stringify(patch[f]) !== JSON.stringify(task[f]));
  if (contractChanged && task.status !== 'created') {
    throw new Error('task contract (requirements/acceptance) is immutable after dispatch');
  }
  if ('status' in patch && patch.status !== task.status) {
    if (!STATUSES.includes(patch.status)) throw new Error(`invalid status: ${patch.status}`);
    const allowed = TRANSITIONS[task.status] || [];
    if (!allowed.includes(patch.status)) {
      throw new Error(`illegal transition: ${task.status} → ${patch.status}`);
    }
  }
  const next = { ...task, ...patch };
  return writeMeta(next);
}

export function listTasks(filter = {}) {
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
    .filter(Boolean)
    .filter((t) => (filter.status ? t.status === filter.status : true));
}
