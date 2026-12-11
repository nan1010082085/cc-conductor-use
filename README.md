# cc-conductor-use (ccu)

[English](README.md) | [简体中文](README.zh-CN.md)

[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org)
[![typescript](https://img.shields.io/badge/TypeScript-strict-blue)](tsconfig.json)
[![tests](https://img.shields.io/badge/tests-52%20passing-success)](#)

**Give Claude a hand for dispatching and reviewing work** — Let Claude orchestrate coding agents: dispatch, verify, rework, merge.

Claude owns design, decomposition, acceptance and merging. The hands-on coding/testing work goes to **codex / cursor / dsh / claude** agents running in isolated git worktrees — verified on two layers (function + UI), merged to the main branch when they pass, sent back for rework when they don't (≤ 2 rounds).

## Highlights

| | |
|---|---|
| 📋 **Task brief as contract** | The dispatch payload *is* the acceptance checklist — frozen after dispatch, never judged against new standards |
| 🌳 **Git-managed isolation** | Worktrees are plain git (`git worktree add`), created by Claude/you and passed in — ccu never creates them; merge only after acceptance |
| ✅ **Two-layer acceptance** | Tests + diff machine checks, plus per-criterion UI screenshots compared against your reference image — no fake "done" |
| 🔁 **Rework loop** | Itemized feedback fed back to the same agent, ≤ 2 automatic rounds, escalation for human arbitration |
| 🖥️ **Desktop side-by-side** | One command opens the agent's desktop app on the task workspace to watch it work |
| 🔌 **MCP, both surfaces** | Registers with Claude Code & Claude Desktop; CLI works standalone |
| 👁️ **vr image-aware coding** | Reference images fed to the agent via vision-relay — it codes against your mockup |
| ⚡ **TypeScript** | Strict-typed contracts (Task / Adapter / state machine), zero build step (Node 24 native) |

## Install

```bash
npm i -g cc-conductor-use
claude mcp add ccu -- ccu serve   # Claude Code; for Claude Desktop add an MCP entry (command: ccu, args: [serve])
```

From source: `git clone ... && npm install && npm run build && npm link`, then `scripts/register-mcp.sh` (registers both surfaces + installs the skill).

## Register with Claude (Claude Code + Claude Desktop)

```bash
scripts/register-mcp.sh
```

Idempotently registers `ccu serve` (MCP stdio server) into `~/.claude.json` and the Claude Desktop config, and installs the `ccu-control` dispatch skill into `~/.claude/skills/`. Restart Claude Code / Claude Desktop to activate.

## CLI usage

```bash
ccu dispatch --repo /path/to/repo --title "Make UserCard responsive" \
  --req "single column at 375px" --req "avatar 48px" \
  --accept "[function] all vitest pass" --accept "[UI] matches the mockup" \
  --test "npm test" --preview "npm run dev"     # --agent defaults to codex
ccu status <id>        # status + round
ccu log <id> --tail 50 # agent output
ccu report <id>        # acceptance report (function/UI sections + diff + tests)
ccu accept <id> --note "both layers pass"     # acceptance passed
ccu feedback <id> -m "item 1 not met: ..."   # send back for rework
ccu merge <id>         # merge back to main (passed only)
ccu open <id>          # open the desktop app to watch
ccu agents             # agent registry
```

## Full example (just talk to Claude)

```
You: Make UserCard responsive, dispatch to cursor (mockup attached)
Claude: decomposes → writes task brief ([UI] criteria against your mockup, image into refs/)
       → ccu_dispatch → ccu_status polling → ccu_report + screenshot checks
       → both pass: ccu_accept → ccu_merge ✓  (or: ccu_feedback with screenshots)
```

## Development

```bash
npm test        # 52 tests (node --test, native TypeScript)
npm run typecheck
```

## Documents

- [Design spec (zh)](docs/superpowers/specs/2026-12-10-cc-conductor-use-design.md)
- [Implementation plan (zh)](docs/superpowers/plans/2026-12-10-cc-conductor-use-orchestrator.md)
- [Agent CLI calibration notes](docs/adapters-notes.md)
