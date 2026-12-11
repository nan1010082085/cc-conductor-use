import { createTask, getTask } from './store.ts';
import * as runner from './runner.ts';
import * as accept from './accept.ts';
import { mergeTask, diffSummary } from './workspace.ts';
import { loadConfig } from './config.ts';
import { listAgentCards } from './agents.ts';
import { openTask } from './desktop.ts';
import { registerAdapter } from './adapters/index.ts';
import * as channel from './channel.ts';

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
  registerAdapter({
    name: 'fake-slow',
    appNames: ['Fake'],
    supportsVr: false,
    buildCommand: () => ({
      cmd: process.execPath,
      args: ['-e', 'setTimeout(()=>{},2000)'],
      timeoutMs: 5000,
    }),
  });
}

interface Opts {
  _: string[];
  req?: string[];
  accept?: string[];
  [key: string]: unknown;
}

function parseArgs(argv: string[]): Opts {
  const opts: Opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      if (key === 'req' || key === 'accept') {
        (opts[key] ??= []).push(String(val));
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
  ccu dispatch [--agent <n>] --repo <path> [--workspace <dir>] --title <t> --req <r> [--req ...] --accept <a> [--accept ...] --test <cmd> [--preview <cmd>] [--timeout <ms>]
  ccu status <id>    ccu log <id> [--tail N]    ccu test <id>    ccu diff <id>    ccu report <id>
  ccu accept <id> --note <text>    ccu feedback <id> -m <text>    ccu merge <id>
  ccu open <id>    ccu agents    ccu serve
  ccu channel create [--agent n] --workspace <dir> [--title t]   ccu channel send <id> <消息...>   ccu channel log <id>`;

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const [cmd, ...rest] = argv;
  const opts = parseArgs(rest);
  const id = opts._[0];
  // 读任务前先对账 supervisor 结果，避免 stale running 误判
  const live = () => runner.settleFromSupervisor(getTask(id));

  switch (cmd) {
    case 'dispatch': {
      const cfg = loadConfig();
      const task = createTask({
        title: String(opts.title ?? ''),
        agent: opts.agent ? String(opts.agent) : 'codex',
        repo: String(opts.repo ?? ''),
        requirements: opts.req || [],
        acceptance: opts.accept || [],
        testCommand: String(opts.test ?? ''),
        previewCommand: opts.preview ? String(opts.preview) : null,
        workspace: opts.workspace ? String(opts.workspace) : null,
        timeoutMs: opts.timeout ? Number(opts.timeout) : cfg.timeoutMs,
        maxRounds: cfg.maxRounds,
      });
      await runner.dispatch(task);
      console.log(task.id);
      break;
    }
    case 'status': {
      const t = live();
      const s = runner.status(t);
      console.log(`status: ${s.status} (round ${s.round}/${t.maxRounds})`);
      break;
    }
    case 'log':
      process.stdout.write(runner.readLog(id, opts.tail ? Number(opts.tail) : undefined));
      break;
    case 'test': {
      const r = accept.runTests(live());
      console.log(`exit ${r.exitCode} ${r.ok ? '✅' : '❌'}`);
      console.log(r.tail);
      break;
    }
    case 'diff':
      process.stdout.write(diffSummary(live()));
      break;
    case 'report':
      console.log(accept.report(live()));
      break;
    case 'accept':
      live();
      accept.acceptTask(id, opts.note ? String(opts.note) : '');
      console.log(`${id} → passed`);
      break;
    case 'feedback': {
      live();
      const t = await accept.rejectTask(id, opts.message ? String(opts.message) : '');
      console.log(
        t.status === 'escalated'
          ? `${id} → 已升级人工裁决（返工 ${t.round - 1} 轮用尽，未再派发）`
          : `${id} → 已打回返工（round ${t.round}/${t.maxRounds}）`,
      );
      break;
    }
    case 'merge':
      mergeTask(live());
      console.log(`${id} 已合并回主分支，可运行清理（git worktree remove）`);
      break;
    case 'open':
      openTask(live());
      break;
    case 'agents': {
      const cards = listAgentCards();
      for (const [name, c] of Object.entries(cards)) {
        console.log(`${name} — CLI: ${c.cli} | 桌面端: ${(c.appNames || []).join(',')} | vr: ${!!c.supportsVr}`);
      }
      break;
    }
    case 'channel': {
      const [sub, ...r] = rest;
      const cid = r[0];
      if (sub === 'create') {
        const ch = channel.createChannel({
          agent: opts.agent ? String(opts.agent) : 'codex',
          workspace: String(opts.workspace ?? opts.repo ?? ''),
          title: String(opts.title ?? ''),
        });
        console.log(ch.id);
      } else if (sub === 'send') {
        const msg = r.slice(1).join(' ');
        const r2 = await channel.send(cid, msg, { ...(opts.visible ? { visible: true } : {}) });
        console.log(`[${r2.status}]`);
        console.log(r2.reply);
      } else if (sub === 'list') {
        const rows = channel.listChannels(opts.workspace ? String(opts.workspace) : undefined);
        for (const c of rows) {
          const last = c.turns[c.turns.length - 1];
          console.log(`${c.id}  ${c.agent}  @ ${c.workspace}  轮次:${c.turns.length}  最近:${last ? last.status : '-'}`);
        }
      } else if (sub === 'watch') {
        await channel.watch(cid);
      } else if (sub === 'log') {
        console.log(channel.log(cid, opts.tail ? Number(opts.tail) : undefined));
      } else {
        console.log('用法: ccu channel create [--agent n] --workspace <dir> [--title t] | ccu channel send <id> <消息...> | ccu channel log <id>');
        process.exitCode = 1;
      }
      break;
    }
    case 'serve': {
      const { startMcpServer } = await import('./mcp.ts');
      startMcpServer();
      break;
    }
    default:
      console.log(USAGE);
      if (cmd && cmd !== 'help' && cmd !== '--help') process.exitCode = 1;
  }
}
