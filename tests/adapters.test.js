import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { registerAdapter, getAdapter, listAdapters } = await import('../src/adapters/index.js');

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
  await import('../src/adapters/codex.js'); // 自注册
  const codex = getAdapter('codex');
  assert.equal(codex.name, 'codex');
  assert.deepEqual(codex.appNames, ['ChatGPT']);
  assert.equal(codex.supportsVr, true);
  // prompt 通道：buildCommand 读 promptPath 文件，内容内联进 args
  const promptPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ccu-p-')) + '/prompt.md';
  fs.writeFileSync(promptPath, 'PROMPT-内容-测试', 'utf8');
  const { cmd, args, timeoutMs } = codex.buildCommand(task, promptPath);
  assert.equal(cmd, 'codex');
  assert.ok(args.includes('exec'));
  assert.ok(args.some((a) => a.includes('PROMPT-内容-测试')));
  assert.equal(timeoutMs, 12345);
});
