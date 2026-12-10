import fs from 'node:fs';
import path from 'node:path';
import { ccuHome } from './store.js';

const DEFAULTS = { maxRounds: 2, timeoutMs: 1800000 };

export function loadConfig() {
  const p = path.join(ccuHome(), 'config.json');
  if (!fs.existsSync(p)) return { ...DEFAULTS };
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(p, 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}
