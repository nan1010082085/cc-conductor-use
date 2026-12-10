const registry = new Map();

export function registerAdapter(adapter) {
  if (!adapter || !adapter.name || typeof adapter.buildCommand !== 'function') {
    throw new Error('adapter must have {name, buildCommand}');
  }
  registry.set(adapter.name, adapter);
  return adapter;
}

export function getAdapter(name) {
  const a = registry.get(name);
  if (!a) throw new Error(`unknown agent adapter: ${name}`);
  return a;
}

export function listAdapters() {
  return [...registry.values()];
}
