export { registerAdapter, getAdapter, listAdapters } from './registry.js';

// 内置适配器按序自动注册：codex → cursor → dsh → claude
// （import 即注册；注册表在 registry.js，无循环依赖）
import './codex.js';
import './cursor.js';
import './dsh.js';
import './claude.js';
