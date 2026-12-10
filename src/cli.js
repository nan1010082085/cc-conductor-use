import { createTask, getTask } from './store.js';
import * as runner from './runner.js';
import * as accept from './accept.js';
import { mergeTask, diffSummary } from './workspace.js';
import { loadConfig } from './config.js';
import { listAgentCards } from './agents.js';
import { openTask } from './desktop.js';
import { registerAdapter, getAdapter } from './adapters/index.js';

if (process.env.CCU_FAKE_AGENT === '1') {
  registerAdapter({
    name: 'fake-ok',
    appNames: ['Fake'],
    supportsVr: false,
    buildCommand: () => ({
      cmd: process.execPath,
      args: ['-e', "console.log('fake');setTimeout(()=>{},50)"],
      timeoutMs: 5000,
    }),
  });
}

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      if (key === 'req' || key === 'accept') {
        (opts[key] ??= []).push(val);
      } else {
        opts[key] = val;
      }
    } else if (a === '-m' || a === '--note') {
      opts[a === '-m' ? 'message' : 'note'] = argv[++i];
    } else {
      opts._.push(a);
    }
  }
  return opts;
}

const USAGE = `用法:
  ccu dispatch [--agent <n>] --repo <path> --title <t> --req <r> [--req ...] --accept <a> [--accept ...] --test <cmd> [--preview <cmd>] [--timeout <ms>]
  ccu status <id>    ccu log <id> [--tail N]    ccu test <id>    ccu diff <id>    ccu report <id>
  ccu accept <id> --note <text>    ccu feedback <id> -m <text>    ccu merge <id>
  ccu open <id>    ccu agents    ccu serve`;

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  const opts = parseArgs(rest);
  const id = opts._[0];

  switch (cmd) {
    case 'dispatch': {
      const cfg = loadConfig();
      const task = createTask({
        title: opts.title,
        agent: opts.agent || 'codex',
        repo: opts.repo,
        requirements: opts.req || [],
        acceptance: opts.accept || [],
        testCommand: opts.test,
        previewCommand: opts.preview || null,
        timeoutMs: opts.timeout ? Number(opts.timeout) : cfg.timeoutMs,
        maxRounds: cfg.maxRounds,
      });
      await runner.dispatch(task);
      console.log(task.id);
      break;
    }
    case 'status': {
      const t = getTask(id);
      console.log(`status: ${t.status} (round ${t.round}/${t.maxRounds})`);
      break;
    }
    case 'log':
      process.stdout.write(runner.readLog(id, opts.tail ? Number(opts.tail) : undefined));
      break;
    case 'test': {
      const r = accept.runTests(getTask(id));
      console.log(`exit ${r.exitCode} ${r.ok ? '✅' : '❌'}`);
      console.log(r.tail);
      break;
    }
    case 'diff':
      process.stdout.write(diffSummary(getTask(id)));
      break;
    case 'report':
      console.log(accept.report(getTask(id)));
      break;
    case 'accept':
      accept.acceptTask(id, opts.note || '');
      console.log(`${id} → passed`);
      break;
    case 'feedback':
      await accept.rejectTask(id, opts.message || '');
      console.log(`${id} → 已打回返工（round+1）`);
      break;
    case 'merge':
      mergeTask(getTask(id));
      console.log(`${id} 已合并回主分支，可运行清理（git worktree remove）`);
      break;
    case 'open':
      openTask(getTask(id));
      break;
    case 'agents': {
      const cards = listAgentCards();
      for (const [name, c] of Object.entries(cards)) {
        console.log(`${name} — CLI: ${c.cli} | 桌面端: ${(c.appNames || []).join(',')} | vr: ${!!c.supportsVr}`);
      }
      break;
    }
    case 'serve': {
      const { startMcpServer } = await import('./mcp.js');
      startMcpServer();
      break;
    }
    default:
      console.log(USAGE);
      if (cmd && cmd !== 'help' && cmd !== '--help') process.exitCode = 1;
  }
}
