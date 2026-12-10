# cc-conductor-use设计文档

> 日期：2026-12-10。本档是对话收敛的产物，与计划 `docs/superpowers/plans/2026-12-10-cc-conductor-use-orchestrator.md` 配套。

## 意图与背景

用户需要一个**轻量的"派活+验收"层**：通过 Claude Code 把单一职责编码任务（前端/UI 组件、小功能、重构等）派给其他 AI agent（codex、cursor-agent、dsh、claude，未来 antigravity），盯完进度、自动验收、通过收尾或打回返工。

背景决策（对话中已定）：

- **不造大轮子**：GitHub 上 Paseo / Orchestrator.inc / Paradev / Omnigent 均为全栈级重型工作台，对单一职责任务过重；轻量薄层反而是空档，自研成本低（几百行）
- **Orca 已弃用**：太重，且用户已卸载；不做 GUI 自动化框架
- **桌面端不自动化**：`open -a` 打开旁观即可，厂商原生窗口（Cursor.app 等）不做 AppleScript 驱动
- **模型层出圈**：各 agent 用什么模型/上游全由 cc-switch 与各家 CLI 自己的配置决定，ccu 不碰
- **工作区**：每任务独立 git worktree，默认串行派发，允许 2-3 个任务并行

## 目标

1. Claude Code 通过 MCP 工具直接派发/监控/验收/打回任务
2. 四个 agent CLI（codex / cursor-agent / dsh / claude）各有薄适配器，统一无人值守调用
3. 每任务独立 git worktree 工作区，自动创建、可清理
4. 自动验收：跑任务书声明的测试命令 + diff 摘要，由 Claude 对照任务书核对，输出 通过/打回
5. 打回循环：修改意见喂回同一 agent 返工，最多 2 轮，超限升级人工裁决
6. 想旁观时一条命令把桌面端打开到任务工作区

## 非目标（Anti-goals）

- 不做看板 UI / 移动端 / 多机编排 / PR 工作流
- 不做桌面 GUI 自动化（不驱动厂商 app 窗口）
- 不管理模型、账号、代理（cc-switch 的事）
- 不替代 agent 自身的沙箱/权限系统
- 不做任务拆解（拆任务是 Claude Code 总指挥的职责，ccu 只管执行闭环）

## 约束

- Node.js ≥ 18，ESM；运行时依赖仅 `@modelcontextprotocol/sdk`；测试用 `node:test`
- 全部状态在 `~/.ccu/`（`tasks/`、`config.json`）；项目代码不含状态
- 分支命名 `ccu/<task-id>`；worktree 路径默认 `<repo>-worktrees/<task-id>`（仓库无 git 时退化为独立目录）
- **worktree 铁律**：agent 编程一律在任务 worktree + `ccu/<task-id>` 分支进行，禁止在主分支工作区直接派活；验收通过（`passed`）后经 `ccu merge` 合并回主分支，合并成功才许清理 worktree
- 日志与文件一律 UTF-8（中文任务书）
- 返工上限 2 轮（`~/.ccu/config.json` 可配），超限状态 `escalated`
- 单个 agent 干活超时默认 30 分钟（可配），超时杀进程记 `timeout`

## 形态与接线

- **`ccu` 单一二进制两张皮**：终端手敲是 CLI；`ccu serve` 是 MCP server（stdio），同时注册到 **Claude Code（`~/.claude.json`）与 Claude Desktop（`claude_desktop_config.json`）**——用户在哪个界面与 Claude 沟通都具备派发能力
- **派发纪律内嵌工具描述**：Claude Desktop 无 skill 机制，任务书必含验收标准、前端必写 `[UI]` 条目、默认 codex、打回要条目化意见等纪律直接写进 MCP 工具 description，任何界面的 Claude 拿到即会用；指挥 skill 仅是 Claude Code 侧的增强
- **流程是对话式的**：需求沟通→设计+边界确认（可多轮）→边界收敛后 Claude 自动拆解派发，不依赖特定口令；"派给 xx"只用于覆盖默认 agent
- **任务类型通用**：编码、测试、重构、代码审查等可执行任务同一任务书格式（requirements/acceptance），验收方式随任务类型（编码=测试+diff+UI 截图；测试=用例覆盖+通过率等）
- **agent 清单（纯注册表）**：`~/.ccu/agents.json` 只登记 agent 名、CLI 适配器、桌面 app 名（供 `ccu open`）。**不做能力/职责分工**——派发目标以用户点名为主，**未点名默认派 codex 编码**，点名覆盖
- **干活通道钉死**：编码一律走 agent CLI 无人值守模式；桌面端仅供 `ccu open` 旁观，不做 GUI 自动化
- **参考材料**：用户给的图、选型/设计文档落 `<taskDir>/refs/`，任务书文本引用；界面验收时截图与 refs/ 原图对照核对

## 任务书契约（拆解→派发→验收的对应关系）

**任务书是派发与验收的同一份契约**，一书、一派、一验，一一锁死：

- **拆解在前**：产品设计/大需求由 Claude Code（总指挥）拆成若干独立可验收的任务，每任务写成一份任务书。ccu 不负责拆解，只保证单任务闭环。任务书可引用工作区内的设计文档路径作背景资料（agent 自行阅读），设计文档本身不派发
- **派发内容 = 任务书全文**（落盘 `prompt.md`：目标、requirements 逐条、acceptance 逐条、testCommand、返工意见历史）+ worktree 内的代码，整体喂给 agent 无人值守 CLI
- **验收对照同一份清单**：dispatch 时写入的 `acceptance[]` 就是 `report` 的核对清单，派发那一刻锁死
- **派发后不可变**：requirements/acceptance 发出后不得修改；唯一允许的变更是打回时追加"返工意见"段（留痕）
- **验收不加码**：核对只对任务书条目；验收中发现任务书未覆盖的问题属于任务书的锅，走补单新任务，不在原单加码
- **验收标准为空拒绝派发**：无验收标准的契约不能闭环，硬闸拒收

## 核心流程

```
用户指令 → Claude Code 写任务书（目标/要求/验收标准/测试命令）
  → ccu dispatch --agent <name> --repo <path> --title T --req ... --accept ... --test "cmd"
  → 建 worktree + 生成 prompt → 适配器 shell 调用 agent CLI（后台）
  → ccu status / ccu log 监控
  → 完工自动验收：ccu test（跑测试）+ ccu diff（diff 摘要）
  → Claude 对照任务书核对：
      通过 → ccu accept（收尾报告）→ ccu merge（合并回主分支，收尾）
      打回 → ccu feedback -m "意见"（round+1 重新派发，≤2 轮，超限 escalated）
  → 可选 ccu open（把桌面端打开到 worktree 旁观）
```

## 适配器契约

**双轨**：适配器分 CLI 轨与桌面端轨——CLI 轨（本期实现，无人值守调用，完全 CLI 编程即可干活）为主轨；桌面端轨（同一任务书喂进桌面端对话）预留扩展位，后续实现不阻塞本期。

每个适配器导出 `{ name, appNames, supportsVr, buildCommand(task, promptPath) → {cmd, args, env, timeoutMs} }`。适配器只负责把任务书喂给对应 CLI 的无人值守模式并退出：

**vr（vision-relay）包裹**：任务含参考图（`refs/` 有图片）且适配器 `supportsVr` 时，runner 用 `vr` 包裹命令调用，把参考图喂给编码模型（看图编码）。目前 vr 可包裹 claude 与 codex（cursor/dsh 暂不支持，带图任务派给 claude/codex 或由 Claude 转述图像要求）；实施时逐家核实。

| agent | 无人值守调用 | 备注 |
|-------|------------|------|
| codex | `codex exec` | 实施时以 `--help` 校准参数 |
| cursor-agent | `cursor-agent -p` | 输出走 `--output-format json`（若支持） |
| dsh | `dsh` 对应 headless 子命令 | 实施时以 `--help` 校准 |
| claude | `claude -p` | 同上 |

> 家族的登录态/模型/cc-switch 链路一律继承环境，不适配。antigravity 等新 agent = 加一个适配器文件 + agents.json 一行。

## 任务数据模型

`~/.ccu/tasks/<id>/` 下：`meta.json`（任务书+状态机）、`prompt.md`（喂给 agent 的任务书全文）、`run.log`（agent 输出）、`result.md`（验收报告）。

`meta.json` 关键字段：`id, title, agent, repo, workspace, branch, requirements[], acceptance[], testCommand, previewCommand?, status, round, maxRounds, createdAt, timeoutMs`。界面验收证据存 `evidence/` 子目录。

状态机：`created → running → done → passed | rejected → running(返工) | escalated`。

## 验收语义

- **机器部分**（ccu 保证）：跑 `testCommand` 收 exit code + 输出尾部；`git diff <base>...ccu/<id> --stat` 摘要；两者进验收报告
- **功能验收**：对照 requirements/acceptance 中 `[功能]`/无前缀条目逐条核对 diff 与测试结果
- **界面验收（前端任务必做）**：acceptance 中 `[UI]` 前缀条目为界面标准；Claude 用 `previewCommand`（任务书可选字段，meta.json 同名字段）把工作区前端跑起来，浏览器逐条截图核对（布局/尺寸/状态/配色），截图证据存 `<taskDir>/evidence/`，报告逐条附截图路径与结论
- **合并门槛 = 功能+界面双过**：任一不过走打回，打回意见附截图路径
- **判断部分**（Claude 保证）：对照 requirements/acceptance 逐条核对，给 `accept` 或 `feedback`
- **合并语义**：验证通过后由 Claude 直接执行 `ccu merge` 合并回主分支，不逐单等待用户确认；验收报告与 git log 留痕可随时抽查
- 打回意见必须落到具体条目；`ccu feedback` 把意见追加进 prompt.md 后重派

## 取舍记录

- **方案 A（纯 CLI）**：缺"看得多"体验 → 弃
- **方案 B（GUI 驱动桌面端）**：脆、重、无现成轮子 → 弃
- **方案 C（混合调度层，轻量版）**：**选中**。CLI 为主通道 + `open -a` 旁观；验收闭环是自研重点
- 重型工作台（Paseo/Orchestrator.inc/Paradev/Omnigent）不引入，将来全栈大任务再评估
