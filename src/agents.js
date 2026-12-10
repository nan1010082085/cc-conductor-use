import fs from 'node:fs';
import path from 'node:path';
import { ccuHome } from './store.js';

export function listAgentCards() {
  const p = path.join(ccuHome(), 'agents.json');
  if (!fs.existsSync(p)) {
    fs.mkdirSync(ccuHome(), { recursive: true });
    fs.copyFileSync(new URL('./agents.default.json', import.meta.url), p);
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
