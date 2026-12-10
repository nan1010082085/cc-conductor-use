# cc-conductor-use（ccu）

给 Claude 的"派活+验收"之手：Claude 负责设计、拆解、验收、合并，真正动手的编码/测试活派给 **codex / cursor / dsh / claude** 等 agent 在独立 git worktree 里干——干完验（功能+界面双层）、验过合并回主分支、验不过打回返工（≤2 轮）。

## 安装

```bash
git clone https://github.com/nan1010082085/cc-conductor-use && cd cc-conductor-use
npm install
npm link          # 之后可直接用 ccu 命令；或始终用 node bin/ccu.js
```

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
