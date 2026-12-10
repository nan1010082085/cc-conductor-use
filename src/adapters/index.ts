export { registerAdapter, getAdapter, listAdapters } from './registry.ts';
export type { Adapter, Command } from './registry.ts';

// 内置适配器按序自动注册：codex → cursor → dsh → claude
// （import 即注册；注册表在 registry.ts，无循环依赖）
import './codex.ts';
import './cursor.ts';
import './dsh.ts';
import './claude.ts';
