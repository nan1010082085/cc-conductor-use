import { createTask, getTask } from './store.ts';
import type { Task } from './store.ts';
import * as runner from './runner.ts';
import * as accept from './accept.ts';
import { mergeTask } from './workspace.ts';
import { listAgentCards } from './agents.ts';
import { openTask } from './desktop.ts';
import { loadConfig } from './config.ts';
import * as channel from './channel.ts';

const live = (id: string): Task => runner.settleFromSupervisor(getTask(id));

const DISPATCH_DISCIPLINE =
  '派发纪律：任务类型通用（编码/测试/重构/审查）；acceptance（验收标准）必填且逐条可核对；' +
  '前端/UI 任务必须写 [UI] 前缀验收条目并带 previewCommand；agent 缺省 codex（用户点名才换）；' +
  '打回意见必须条目化（每条指出哪个验收标准未达标）。';

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const TOOLS: ToolDef[] = [
  {
    name: 'ccu_dispatch',
    description:
      '把一个编码/测试/重构/审查任务派给 coding agent（codex/cursor/dsh/claude），在独立 git worktree 中执行。' +
      DISPATCH_DISCIPLINE,
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'agent 名：codex/cursor/dsh/claude，缺省 codex' },
        repo: { type: 'string', description: '目标 git 仓库路径' },
        workspace: { type: 'string', description: '工作区路径（如 git worktree），缺省=repo；ccu 不建 worktree，隔离由调用方 git 管理' },
        title: { type: 'string' },
        requirements: { type: 'array', items: { type: 'string' }, description: '要求，逐条' },
        acceptance: { type: 'array', items: { type: 'string' }, description: '验收标准，逐条，必填；UI 条目以 [UI] 开头' },
        testCommand: { type: 'string', description: '验收测试命令' },
        previewCommand: { type: 'string', description: '前端预览命令（含 [UI] 条目时必填）' },
        timeoutMs: { type: 'number' },
      },
      required: ['repo', 'title', 'requirements', 'acceptance', 'testCommand'],
    },
  },
  {
    name: 'ccu_status',
    description: '查任务状态与返工轮次',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'ccu_log',
    description: '看任务执行过程输出（agent 全量日志）',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, tail: { type: 'number', description: '只看最后 N 行' } },
      required: ['id'],
    },
  },
  {
    name: 'ccu_report',
    description: '生成验收报告：测试结果 + diff 摘要 + 功能/界面两段核对清单（UI 段列 evidence 截图）',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'ccu_accept',
    description: '验收通过（功能+界面双过后才可调用），记入结论',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, note: { type: 'string' } },
      required: ['id', 'note'],
    },
  },
  {
    name: 'ccu_feedback',
    description: '打回返工：意见必须条目化（对应验收标准逐条），追加进任务书后同 agent 重跑（≤2 轮，超限 escalated）',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, message: { type: 'string' } },
      required: ['id', 'message'],
    },
  },
  {
    name: 'ccu_merge',
    description: '验收通过后合并任务分支回主分支（仅 status=passed 可合并）',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'ccu_open',
    description: '把 agent 桌面端打开到任务工作区旁观（只看不干）',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'ccu_channel_create',
    description:
      '开一条 Claude⇄agent 持续会话通道（同一会话内可反复追问/改指令——这才是"操作 agent"）。' +
      '派给 agent 的后续消息走会话续接，不开新会话。' + DISPATCH_DISCIPLINE,
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'codex/cursor/dsh/claude，缺省 codex' },
        workspace: { type: 'string', description: '工作区目录（agent 会话绑定它）' },
        title: { type: 'string' },
      },
      required: ['workspace'],
    },
  },
  {
    name: 'ccu_channel_send',
    description: '向通道发一条消息并等待本轮回复（第 2 轮起自动走会话续接 resume/continue）',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, message: { type: 'string' }, timeoutMs: { type: 'number' } },
      required: ['id', 'message'],
    },
  },
  {
    name: 'ccu_channel_log',
    description: '读通道完整对话 transcript（我发的消息 + agent 每轮回复）',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, tail: { type: 'number' } },
      required: ['id'],
    },
  },
  {
    name: 'ccu_channel_list',
    description: '列出协作通道（同一工作区可挂多个 agent——多 agent 协作；含各自轮次与状态）',
    inputSchema: { type: 'object', properties: { workspace: { type: 'string' } } },
  },
  {
    name: 'ccu_agents',
    description: '列出可派发的 agent 清单（名称/CLI/桌面 app/vr 支持）',
    inputSchema: { type: 'object', properties: {} },
  },
];

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

function ok(text: string): ToolResult {
  return { content: [{ type: 'text', text: String(text) }] };
}

function err(text: string): ToolResult {
  return { content: [{ type: 'text', text: String(text) }], isError: true };
}

interface DispatchArgs {
  agent?: string;
  repo: string;
  title: string;
  requirements?: string[];
  acceptance: string[];
  testCommand: string;
  previewCommand?: string;
  workspace?: string;
  timeoutMs?: number;
}

export async function handleTool(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  try {
    switch (name) {
      case 'ccu_dispatch': {
        const a = args as unknown as DispatchArgs;
        if (!Array.isArray(a.acceptance) || a.acceptance.length === 0) {
          return err('acceptance（验收标准）必填且不能为空——没有验收标准的任务不能派发');
        }
        const cfg = loadConfig();
        const task = createTask({
          title: a.title,
          agent: a.agent || 'codex',
          repo: a.repo,
          requirements: a.requirements || [],
          acceptance: a.acceptance,
          testCommand: a.testCommand,
          previewCommand: a.previewCommand || null,
          workspace: a.workspace || null,
          timeoutMs: a.timeoutMs || cfg.timeoutMs,
          maxRounds: cfg.maxRounds,
        });
        await runner.dispatch(task);
        return ok(`已派发 ${task.agent}，任务 id: ${task.id}`);
      }
      case 'ccu_status': {
        const t = getTask(String(args.id));
        const s = runner.status(t);
        return ok(`status: ${s.status} (round ${s.round}/${t.maxRounds})`);
      }
      case 'ccu_log':
        return ok(runner.readLog(String(args.id), args.tail ? Number(args.tail) : undefined));
      case 'ccu_report':
        return ok(accept.report(live(String(args.id))));
      case 'ccu_accept': {
        live(String(args.id));
        return ok(`已验收通过：${accept.acceptTask(String(args.id), String(args.note ?? '')).id}`);
      }
      case 'ccu_feedback': {
        live(String(args.id));
        const t = await accept.rejectTask(String(args.id), String(args.message ?? ''));
        return t.status === 'escalated'
          ? ok(`返工轮次用尽，已升级人工裁决（未再派发）：round ${t.round}/${t.maxRounds}`)
          : ok(`已打回返工：round ${t.round}/${t.maxRounds}，status: ${t.status}`);
      }
      case 'ccu_merge':
        mergeTask(live(String(args.id)));
        return ok(`${args.id} 已合并回主分支`);
      case 'ccu_open': {
        const t = live(String(args.id));
        openTask(t);
        return ok(`已打开 ${t.agent} 桌面端到任务工作区`);
      }
      case 'ccu_channel_create': {
        const ch = channel.createChannel({
          agent: String(args.agent ?? 'codex'),
          workspace: String(args.workspace),
          title: String(args.title ?? ''),
        });
        return ok(`通道已开：${ch.id}（${ch.agent} @ ${ch.workspace}）`);
      }
      case 'ccu_channel_send': {
        const r = await channel.send(String(args.id), String(args.message), {
          ...(args.timeoutMs ? { timeoutMs: Number(args.timeoutMs) } : {}),
        });
        return ok(`[${r.status}]\n${r.reply}`);
      }
      case 'ccu_channel_log':
        return ok(channel.log(String(args.id), args.tail ? Number(args.tail) : undefined));
      case 'ccu_channel_list':
        return ok(JSON.stringify(channel.listChannels(args.workspace ? String(args.workspace) : undefined).map((c) => ({ id: c.id, agent: c.agent, workspace: c.workspace, turns: c.turns.length, last: c.turns[c.turns.length - 1]?.status })), null, 2));
      case 'ccu_agents':
        return ok(JSON.stringify(listAgentCards(), null, 2));
      default:
        return err(`unknown tool: ${name}`);
    }
  } catch (e) {
    return err(String((e as Error).message || e));
  }
}

export function startMcpServer(): Promise<unknown> {
  // 延迟 import：保持 handleTool 可独立于传输使用
  return (async () => {
    const { Server } = await import('@modelcontextprotocol/sdk/server/index.js');
    const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
    const { ListToolsRequestSchema, CallToolRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');

    const server = new Server({ name: 'ccu', version: '0.1.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }) as never);
    server.setRequestHandler(CallToolRequestSchema, async (req: { params: { name: string; arguments?: Record<string, unknown> } }) =>
      handleTool(req.params.name, req.params.arguments || {}) as never,
    );
    await server.connect(new StdioServerTransport());
    return server;
  })();
}
