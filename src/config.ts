import fs from 'node:fs';
import path from 'node:path';
import { ccuHome } from './store.ts';

export interface CcuConfig {
  maxRounds: number;
  timeoutMs: number;
}

const DEFAULTS: CcuConfig = { maxRounds: 2, timeoutMs: 1800000 };

export function loadConfig(): CcuConfig {
  const p = path.join(ccuHome(), 'config.json');
  if (!fs.existsSync(p)) return { ...DEFAULTS };
  try {
    return { ...DEFAULTS, ...(JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<CcuConfig>) };
  } catch {
    return { ...DEFAULTS };
  }
}
