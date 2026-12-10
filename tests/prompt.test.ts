import { test } from 'node:test';
import assert from 'node:assert';

const { buildPrompt } = await import('../src/prompt.ts');

const task = {
  id: '2026-12-10-abc123',
  title: '把 UserCard 组件改成响应式布局',
  agent: 'cursor',
  repo: '/tmp/repo',
  workspace: '/tmp/repo-wt',
  branch: 'ccu/2026-12-10-abc123',
  requirements: ['375px 宽度下改为单列布局', '头像在窄屏下缩小到 48px'],
  acceptance: ['[功能] 现有 vitest 用例全部通过', '[UI] 与 refs/原图.png 一致'],
  testCommand: 'npm test',
  previewCommand: 'npm run dev',
  status: 'created',
  round: 0,
  maxRounds: 2,
  createdAt: '2026-12-10T00:00:00.000Z',
  timeoutMs: 1800000,
};

test('test_prompt_utf8_roundtrip', () => {
  const s = buildPrompt(task);
  assert.equal(Buffer.from(s, 'utf8').toString('utf8'), s);
  assert.ok(s.includes(task.title));
  assert.ok(s.includes('验收标准'));
  assert.ok(s.includes('375px 宽度下改为单列布局'));
  assert.ok(s.includes('[UI] 与 refs/原图.png 一致'));
  assert.ok(s.includes('npm test'));
});

test('test_prompt_includes_feedback_history', () => {
  const s = buildPrompt(task, ['要求2 未实现：按钮无 loading 态，请补']);
  assert.ok(s.includes('返工意见'));
  assert.ok(s.includes('要求2 未实现：按钮无 loading 态，请补'));
});
