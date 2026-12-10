import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const BIN = path.join(ROOT, 'bin', 'ccu.js');

let env;
beforeEach(() => {
  env = { ...process.env, CCU_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-home-')), CCU_FAKE_AGENT: '1' };
});

function ccu(...args) {
  return execFileSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' });
}

function newRepoDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-plain-'));
}

test('test_dispatch_and_status_roundtrip', () => {
  const repo = newRepoDir();
  const out = ccu('dispatch', '--agent', 'fake-ok', '--repo', repo, '--title', '测试任务', '--req', '要求1', '--accept', '验收1', '--test', 'true');
  const id = out.trim().split('\n').pop();
  assert.match(id, /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/);
  let s = '';
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    s = ccu('status', id);
    if (s.includes('done')) break;
    execFileSync('sleep', ['0.2']);
  }
  assert.ok(s.includes('done'), `status 输出应含 done，实际: ${s}`);
  assert.ok(ccu('log', id).length > 0);
});

test('test_agents_lists_four', () => {
  const out = ccu('agents');
  for (const n of ['codex', 'cursor', 'dsh', 'claude']) assert.ok(out.includes(n), `缺 ${n}`);
  for (const app of ['ChatGPT', 'Cursor', 'DeepSeek Harness', 'Claude']) assert.ok(out.includes(app), `缺 ${app}`);
  assert.ok(!out.includes('skills'), '不应含能力/分工字段');
});

test('test_open_invokes_macos_open', () => {
  const repo = newRepoDir();
  env.CCU_DRY_OPEN = '1';
  const out = ccu('dispatch', '--agent', 'fake-ok', '--repo', repo, '--title', 'T', '--req', 'r', '--accept', 'a', '--test', 'true');
  const id = out.trim().split('\n').pop();
  const open = ccu('open', id);
  assert.ok(open.includes('open -a'));
  assert.ok(open.includes(repo));
});
