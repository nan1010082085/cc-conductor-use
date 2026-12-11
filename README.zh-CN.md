# cc-conductor-use（ccu）

[English](README.md) | [简体中文](README.zh-CN.md)

[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org)
[![typescript](https://img.shields.io/badge/TypeScript-strict-blue)](tsconfig.json)
[![tests](https://img.shields.io/badge/tests-52%20passing-success)](#)

**给 Claude 的"派活+验收"之手** — Let Claude orchestrate coding agents: dispatch, verify, rework, merge.

Claude 负责设计、拆解、验收、合并；真正动手的编码/测试活派给 **codex / cursor / dsh / claude** 等 agent 在独立 git worktree 里干——干完验（功能+界面双层）、验过合并回主分支、验不过打回返工（≤2 轮）。

**核心能力**

| | |
|---|---|
| 📋 **任务书契约** | 派发内容 = 验收依据的同一份契约，派发后锁死，验收不加码 |
| 🌳 **git 管理隔离** | worktree 就是普通 git（`git worktree add`），由 Claude/你建好传入，ccu 不主动创建；验收通过才合并 |
| ✅ **双层验收** | 测试 + diff 机器核对 ＋ 前端界面逐条截图对照原图，防 agent 假成功 |
| 🔁 **打回返工** | 条目化意见喂回同一 agent，≤2 轮自动返工，超限升级人工 |
| 🖥️ **桌面端旁观** | 一条命令打开 agent 桌面端到工作区看它干活 |
| 🔌 **MCP 双端** | Claude Code / Claude Desktop 注册即用，CLI 独立可用 |
| 👁️ **vr 看图编码** | 任务带参考图时经 vision-relay 喂给 agent，对着原图写代码 |
| ⚡ **TypeScript** | Task/适配器/状态机全契约严格类型，零构建步骤（Node 24 原生跑 .ts） |

## 安装

```bash
npm i -g cc-conductor-use
claude mcp add ccu -- ccu serve   # Claude Code；Claude Desktop 在配置里加同名 MCP（command: ccu，args: [serve]）
```

从源码安装：`git clone ... && npm install && npm run build && npm link`，然后跑 `scripts/register-mcp.sh`（双端注册 + 安装指挥 skill）。

## 注册到 Claude（Claude Code + Claude Desktop）

```bash
scripts/register-mcp.sh
```

幂等注册 `ccu serve`（MCP stdio server）到 `~/.claude.json` 与 Claude Desktop 配置，并安装指挥 skill 到 `~/.claude/skills/ccu-control/`。重启 Claude Code / Claude Desktop 后生效。

## CLI 用法

```bash
ccu dispatch --repo /path/to/repo --title "改 UserCard 响应式" \
  --req "375px 单列" --req "头像 48px" \
  --accept "[功能] vitest 全过" --accept "[UI] 与原图一致" \
  --test "npm test" --preview "npm run dev"     # --agent 缺省 codex
ccu status <id>        # 状态 + 轮次
ccu log <id> --tail 50 # agent 过程输出
ccu report <id>        # 验收报告（功能/界面两段 + diff + 测试）
ccu accept <id> --note "双过"     # 验收通过
ccu feedback <id> -m "条目1 未达标：…"   # 打回返工
ccu merge <id>         # 合并回主分支（仅 passed）
ccu open <id>          # 桌面端旁观
ccu agents             # agent 注册清单
```

## 完整使用示例（Claude 里说人话即可）

```
你：把 UserCard 改成响应式，派给 cursor（附原图）
Claude：拆解 → 写任务书（[UI] 条目对照原图，图落 refs/）→ ccu_dispatch
       → ccu_status 盯进度 → ccu_report + 截图核对
       → 双过：ccu_accept → ccu_merge ✓（或：ccu_feedback 附截图打回）
```

## 设计文档

- [设计 spec](docs/superpowers/specs/2026-12-10-cc-conductor-use-design.md)
- [实施计划](docs/superpowers/plans/2026-12-10-cc-conductor-use-orchestrator.md)
- [agent CLI 校准笔记](docs/adapters-notes.md)
