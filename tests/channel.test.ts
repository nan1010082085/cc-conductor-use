import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmpDir } from './helpers.ts';

beforeEach(() => {
  process.env.CCU_HOME = mkTmpDir('ccu-home-');
});

const { createChannel, getChannel, send, log } = await import('../src/channel.ts');
const { registerAdapter } = await import('../src/adapters/index.ts');

const FOLLOW_MARKER = 'followup-ran.txt';
registerAdapter({
  name: 'fake-ch',
  appNames: ['Fake'],
  supportsVr: false,
  buildCommand: (t, p) => ({ cmd: process.execPath, args: ['-e', "console.log('turn1-reply')"], timeoutMs: 2000 }),
  buildFollowUpCommand: (t, p) => ({ cmd: process.execPath, args: ['-e', `require('fs').writeFileSync('${FOLLOW_MARKER}','1');console.log('turn2-reply')`], timeoutMs: 2000 }),
});

test('test_channel_create_and_first_send', async () => {
  const ws = mkTmpDir('ws-');
  const ch = createChannel({ agent: 'fake-ch', workspace: ws, title: '测试通道' });
  const r = await send(ch.id, '第一条消息');
  assert.equal(r.status, 'done');
  const c = getChannel(ch.id);
  assert.equal(c.turns.length, 1);
  assert.equal(c.turns[0].message, '第一条消息');
});

test('test_channel_send_continuity_uses_followup', async () => {
  const ws = mkTmpDir('ws-');
  const ch = createChannel({ agent: 'fake-ch', workspace: ws, title: 't' });
  await send(ch.id, '第一条');
  await send(ch.id, '第二条（应续聊）');
  assert.ok(fs.existsSync(path.join(ws, FOLLOW_MARKER)), '第 2 轮必须走 buildFollowUpCommand（会话续接）');
  assert.equal(getChannel(ch.id).turns.length, 2);
  assert.ok(log(ch.id).includes('第一条'));
  assert.ok(log(ch.id).includes('turn2-reply'));
});

test('test_channel_transcript_records_replies', async () => {
  const ws = mkTmpDir('ws-');
  const ch = createChannel({ agent: 'fake-ch', workspace: ws, title: 't' });
  await send(ch.id, '你好');
  const t = log(ch.id);
  assert.ok(t.includes('你好'));
  assert.ok(t.includes('turn1-reply'), 'transcript 必须含 agent 回复');
});

test('test_turn_records_agent_session_id', async () => {
  const ws = mkTmpDir('ws-');
  registerAdapter({
    name: 'fake-sess',
    appNames: ['Fake'],
    supportsVr: false,
    buildCommand: () => ({ cmd: process.execPath, args: ['-e', "console.log('session id: 01a264b3-2435-7b73-af60-cb26b0db469e');console.log('ok')"], timeoutMs: 2000 }),
    buildFollowUpCommand: () => ({ cmd: process.execPath, args: ['-e', "console.log('ok2')"], timeoutMs: 2000 }),
  });
  const ch = createChannel({ agent: 'fake-sess', workspace: ws, title: 't' });
  await send(ch.id, 'hi');
  assert.equal(getChannel(ch.id).turns[0].agentSessionId, '01a264b3-2435-7b73-af60-cb26b0db469e');
});
