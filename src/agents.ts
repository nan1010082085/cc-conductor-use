import fs from 'node:fs';
import path from 'node:path';
import { ccuHome } from './store.ts';

export interface AgentCard {
  cli: string;
  appNames: string[];
  supportsVr: boolean;
}

export type AgentCards = Record<string, AgentCard>;

export function listAgentCards(): AgentCards {
  const p = path.join(ccuHome(), 'agents.json');
  if (!fs.existsSync(p)) {
    fs.mkdirSync(ccuHome(), { recursive: true });
    fs.copyFileSync(new URL('./agents.default.json', import.meta.url), p);
  }
  return JSON.parse(fs.readFileSync(p, 'utf8')) as AgentCards;
}
