import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const { registerAdapter, getAdapter, listAdapters } = await import('../src/adapters/index.ts');

const task = {
  id: '2026-12-10-abc123',
  title: '任务',
  requirements: ['r'],
  acceptance: ['a'],
  testCommand: 'true',
  timeoutMs: 12345,
};

test('test_adapter_registry_roundtrip', () => {
  const a = { name: 'codex', appNames: ['ChatGPT'], supportsVr: true, buildCommand: () => ({}) };
  registerAdapter(a);
  assert.equal(getAdapter('codex'), a);
  assert.throws(() => getAdapter('nope'));
});

test('test_codex_build_command_shape', async () => {
  const codex = (await import('../src/adapters/codex.ts')).default;
  assert.equal(codex.name, 'codex');
  assert.deepEqual(codex.appNames, ['ChatGPT']);
  assert.equal(codex.supportsVr, true);
  // prompt 通道：buildCommand 读 promptPath 文件，内容内联进 args
  const promptPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-p-')) + '/prompt.md';
  fs.writeFileSync(promptPath, 'PROMPT-内容-测试', 'utf8');
  const { cmd, args, timeoutMs } = codex.buildCommand(task, promptPath);
  assert.equal(cmd, 'codex');
  assert.ok(args.includes('exec'));
  assert.ok(args.includes('--approve-for-me'), 'codex 无人值守必须带 --approve-for-me（自动审批，否则卡在审批拒绝）');
  assert.ok(args.some((a) => a.includes('PROMPT-内容-测试')));
  assert.equal(timeoutMs, 12345);
});

function writePromptFile() {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-p-')) + '/prompt.md';
  fs.writeFileSync(p, 'PROMPT-内容-测试', 'utf8');
  return p;
}

test('test_cursor_build_command_shape', async () => {
  const a = (await import('../src/adapters/cursor.ts')).default;
  assert.equal(a.name, 'cursor');
  assert.deepEqual(a.appNames, ['Cursor']);
  assert.equal(a.supportsVr, false);
  const { cmd, args, timeoutMs } = a.buildCommand(task, writePromptFile());
  assert.equal(cmd, 'cursor-agent');
  assert.ok(args.some((x) => x === '-p' || x === '--print'));
  assert.ok(args.includes('--trust'), 'cursor 必须带 --trust（信任工作区）');
  assert.ok(args.includes('--force'), 'cursor 必须带 --force（自动放行命令）');
  assert.ok(args.some((x) => x.includes('PROMPT-内容-测试')));
  assert.equal(timeoutMs, 12345);
});

test('test_dsh_build_command_shape', async () => {
  const a = (await import('../src/adapters/dsh.ts')).default;
  assert.equal(a.name, 'dsh');
  assert.deepEqual(a.appNames, ['DeepSeek Harness']);
  assert.equal(a.supportsVr, false);
  const { cmd, args, timeoutMs } = a.buildCommand(task, writePromptFile());
  assert.equal(cmd, 'dsh');
  assert.ok(args.includes('headless'));
  assert.ok(args.some((x) => x.includes('PROMPT-内容-测试')));
  assert.equal(timeoutMs, 12345);
});

test('test_claude_build_command_shape', async () => {
  const a = (await import('../src/adapters/claude.ts')).default;
  assert.equal(a.name, 'claude');
  assert.deepEqual(a.appNames, ['Claude']);
  assert.equal(a.supportsVr, true);
  const { cmd, args, timeoutMs } = a.buildCommand(task, writePromptFile());
  assert.equal(cmd, 'claude');
  assert.ok(args.includes('-p'));
  assert.ok(args.includes('--permission-mode'), 'claude 必须带权限模式（acceptEdits）');
  assert.ok(args.includes('--allowedTools'), 'claude 必须放行工具（否则非交互卡权限）');
  assert.ok(args.some((x) => x.includes('PROMPT-内容-测试')));
  assert.equal(timeoutMs, 12345);
});

test('test_adapters_registered', () => {
  // 子进程隔离注册表：只 import index.js，断言四个内置适配器按序自动注册
  const out = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "const {listAdapters} = await import('./src/adapters/index.ts'); console.log(listAdapters().map(a=>a.name).join(','))"],
    { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8' },
  );
  assert.equal(out.trim(), 'codex,cursor,dsh,claude');
});
