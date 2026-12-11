import type { Task } from '../store.ts';

export interface Command {
  cmd: string;
  args: string[];
  timeoutMs: number;
}

export interface Adapter {
  name: string;
  appNames: string[];
  /** 能被 vr（vision-relay）包裹看图编码 */
  supportsVr: boolean;
  buildCommand(task: Task, promptPath: string): Command;
  /** 通道续聊：同一会话的后续消息（resume/continue 形态）；缺省=buildCommand */
  buildFollowUpCommand?(task: Task, promptPath: string): Command;
}

const registry = new Map<string, Adapter>();

export function registerAdapter(adapter: Adapter): Adapter {
  if (!adapter || !adapter.name || typeof adapter.buildCommand !== 'function') {
    throw new Error('adapter must have {name, buildCommand}');
  }
  registry.set(adapter.name, adapter);
  return adapter;
}

export function getAdapter(name: string): Adapter {
  const a = registry.get(name);
  if (!a) throw new Error(`unknown agent adapter: ${name}`);
  return a;
}

export function listAdapters(): Adapter[] {
  return [...registry.values()];
}
