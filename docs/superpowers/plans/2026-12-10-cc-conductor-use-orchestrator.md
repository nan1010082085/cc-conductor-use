# cc-conductor-useImplementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 轻量"派活+验收"CLI/MCP 工具：Claude Code 把单一职责编码任务派给 codex/cursor-agent/dsh/claude，自动建工作区、监控、验收、打回返工。

**Architecture:** `ccu` 单一 Node 二进制两张皮（CLI + `ccu serve` MCP stdio server）。核心为任务存储（`~/.ccu/tasks/`）、worktree 工作区管理、每 agent 一个薄适配器（shell 调无人值守 CLI）、后台 runner、验收引擎（测试+diff）。

**Tech Stack:** Node.js ≥ 18（ESM）、`@modelcontextprotocol/sdk`（唯一运行时依赖）、`node:test`、git worktree。

**Spec:** `docs/superpowers/specs/2026-12-10-cc-conductor-use-design.md`

## Global Constraints

- Node.js ≥ 18，ESM（`package.json` `"type": "module"`）；运行时依赖仅 `@modelcontextprotocol/sdk`
- 测试框架 `node:test` + `node:assert`，运行 `node --test tests/`
- 状态目录由 `CCU_HOME` 环境变量决定，默认 `~/.ccu`；测试必须设 `CCU_HOME` 指向临时目录
- 分支命名 `ccu/<task-id>`；task-id 格式 `YYYY-MM-DD-<6位随机hex>`
- 所有文件读写 UTF-8；中文任务书内容必须 round-trip 无损
- 返工上限 `maxRounds` 默认 2，第 3 次打回置状态 `escalated` 且不再派发
- 超时默认 `timeoutMs = 1800000`（30 分钟），可被 `~/.ccu/config.json` 覆盖
- 适配器一律只包装命令行，不解析 agent 输出语义（输出全量落 run.log）
- 不做 GUI 自动化；桌面端仅 `open -a`

## Review Focus

1. **agent 假成功**：CLI exit 0 但 diff 为空 —— 验收必须报"无改动"而非通过（Task 6 `diffSummary` 空 → accept 警告；测试 `test_accept_warns_on_empty_diff`）
2. **返工死循环/越轮**：第 3 次 feedback 必须 `escalated` 不再 spawn（Task 6 `test_feedback_escalates_after_max_rounds`）
3. **并行互踩**：同 repo 两个任务的 worktree/分支不得冲突（Task 2 `test_parallel_worktrees_same_repo`）
4. **超时僵尸进程**：超时后子进程被杀、状态 `timeout`、日志保留（Task 5 `test_dispatch_timeout_kills_process`）
5. **中文编码**：中文任务书经 prompt.md → CLI 参数 → 日志全程无损（Task 3 `test_prompt_utf8_roundtrip`）
6. **缺验收标准就派活**：acceptance 为空必须拒绝建任务（Task 1 `test_create_task_rejects_empty_acceptance`）

---

### Task 1: 项目脚手架 + 任务存储

**Files:**
- Create: `package.json`, `.gitignore`
- Create: `src/store.js`
- Test: `tests/store.test.js`

**Interfaces:**
- Produces: `store.js` 导出
  - `createTask({title, agent, repo, requirements: string[], acceptance: string[], testCommand: string, previewCommand?: string|null, timeoutMs?: number}) → Task`
  - `getTask(id: string) → Task`
  - `updateTask(id: string, patch: Partial<Task>) → Task`
  - `listTasks(filter?: {status?: string}) → Task[]`
  - `taskDir(id: string) → string`
  - `Task = {id, title, agent, repo, workspace: string|null, branch: string|null, requirements: string[], acceptance: string[], testCommand: string, previewCommand: string|null, status: 'created'|'running'|'done'|'passed'|'rejected'|'timeout'|'escalated', round: number, maxRounds: number, createdAt: string, timeoutMs: number}`
- `CCU_HOME` 为状态根；`createTask` 生成 `<CCU_HOME>/tasks/<id>/` 与 `meta.json`；`id` 由 `newTaskId()`（同文件导出，格式 `YYYY-MM-DD-<hex6>`）生成

- [ ] **Step 1: 写失败测试**（`tests/store.test.js`，每个用例用 `os.tmpdir()` 新建目录并 `process.env.CCU_HOME` 指过去）
  - `test_create_task_persists_meta`：createTask 后 getTask 返回字段一致（title/agent/requirements/acceptance/testCommand/status='created'/round=0/maxRounds=2）
  - `test_create_task_rejects_empty_acceptance`：acceptance 为 `[]` 时 `assert.throws`
  - `test_update_task_patches_status_and_round`：updateTask({status:'running', round:1}) 后 getTask 反映
  - `test_list_tasks_filters_by_status`：建 2 个任务，update 其一 status='done'，listTasks({status:'done'}) 长度为 1
  - `test_update_task_refuses_to_change_contract_after_dispatch`：status='running' 时 updateTask 改 `requirements`/`acceptance` 须 `assert.throws`（任务书契约派发后不可变；status='created' 时允许）
- [ ] **Step 2: 运行确认失败** — `node --test tests/store.test.js`，期望 FAIL（模块不存在）
- [ ] **Step 3: 实现 `src/store.js`**（fs 直接读写 JSON，无框架；`createTask` 校验 acceptance 非空、title 非空）
- [ ] **Step 4: 运行确认通过** — `node --test tests/store.test.js` 全绿
- [ ] **Step 5: Commit** — `git init`（项目根）、`git add -A && git commit -m "feat: task store with CCU_HOME state dir"`

### Task 2: 工作区管理（git worktree）

**Files:**
- Create: `src/workspace.js`
- Test: `tests/workspace.test.js`

**Interfaces:**
- Consumes: `store.js` 的 `Task`、`updateTask`
- Produces: `workspace.js` 导出
  - `createWorkspace(task: Task) → Task`（写回 `workspace`、`branch` 字段）
  - `cleanupWorkspace(task: Task) → void`（`git worktree remove` + 删分支，失败不抛）
  - `diffSummary(task: Task) → string`（`git diff <base>...<branch> --stat`，非 git 项目返回空串；供 Task 6 复用）
  - `mergeTask(task: Task) → void`（把 `ccu/<id>` 合并回 base 分支；**仅当 `task.status === 'passed'` 才允许，否则抛错**——worktree 铁律：先验收后合并）
- 规则：repo 是 git 仓库 → worktree 建在 `<repo>-worktrees/<id>`（`repo` 去尾斜杠 + `-worktrees`），分支 `ccu/<id>` 从 `resolveBaseBranch(repo)`（`git symbolic-ref --short HEAD`，失败取 `main`）切出；repo 非 git → `workspace = repo` 本身、`branch = null`，不建 worktree

- [ ] **Step 1: 写失败测试**（用 `fs.mkdtemp` 建临时 git 仓库：`git init` + 一个 commit）
  - `test_create_workspace_makes_worktree_and_branch`：createWorkspace 后 `git worktree list` 含新路径、`git branch --list ccu/<id>` 非空、task.workspace/branch 已写回
  - `test_parallel_worktrees_same_repo`：同 repo 建 2 个任务的 worktree，互不报错且路径不同
  - `test_non_git_repo_degrades_to_plain_dir`：非 git 目录时 workspace=repo、branch=null
  - `test_cleanup_workspace_removes_worktree`：cleanup 后 `git worktree list` 不含该路径
  - `test_diff_summary_shows_stat`：在 worktree 里改文件 commit 后 diffSummary 含文件名
  - `test_merge_task_merges_into_base_branch`：updateTask 置 'passed' 后 mergeTask，base 分支 `git log` 含该 commit
  - `test_merge_refuses_before_accept`：status 非 'passed' 时 mergeTask `assert.throws`
- [ ] **Step 2: 运行确认失败** — `node --test tests/workspace.test.js` FAIL
- [ ] **Step 3: 实现 `src/workspace.js`**（`child_process.execFileSync('git', ...)` 同步调用）
- [ ] **Step 4: 运行确认通过**
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: git worktree workspace manager"`

### Task 3: 适配器契约 + codex 适配器

**Files:**
- Create: `src/adapters/index.js`, `src/adapters/codex.js`, `src/prompt.js`
- Test: `tests/adapters.test.js`, `tests/prompt.test.js`

**Interfaces:**
- Produces: `adapters/index.js` 导出 `registerAdapter(a)`, `getAdapter(name: string) → Adapter`, `listAdapters() → Adapter[]`
  - `Adapter = {name: string, appNames: string[], supportsVr: boolean, buildCommand(task: Task, promptPath: string) → {cmd: string, args: string[], timeoutMs: number}}`（`supportsVr`：该 agent 能被 `vr`（vision-relay）包裹看图编码；claude/codex 为 true，cursor/dsh 为 false）
- Produces: `prompt.js` 导出 `buildPrompt(task: Task, feedbackHistory?: string[]) → string`——生成任务书全文（标题、requirements 逐条、acceptance 逐条、testCommand、feedbackHistory 追加为"返工意见"段）
- `codex.js`：`name='codex'`, `appNames=['ChatGPT']`, `buildCommand` → `{cmd:'codex', args:['exec', <promptPath 内容或参数>], ...}`。**实施时先 `codex exec --help` 校准参数形态**（prompt 走文件还是参数、`--json`/`--full-auto` 之类），以 help 为准更新 args——help 输出记入 PR 描述

- [ ] **Step 1: 写失败测试**
  - `test_prompt_utf8_roundtrip`：中文需求/验收标准生成 prompt 后 `Buffer.from(s,'utf8').toString('utf8')` 与原文一致，且含标题、`验收标准` 段
  - `test_prompt_includes_feedback_history`：传 feedbackHistory 含"返工意见"与原文
  - `test_adapter_registry_roundtrip`：registerAdapter + getAdapter('codex') 返回同对象；getAdapter('nope') 抛错
  - `test_codex_build_command_shape`：buildCommand 返回 `cmd` 为 `codex`、args 含 `exec` 与 prompt 通道、`timeoutMs` 等于 task.timeoutMs
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 校准真实 CLI** — 跑 `codex exec --help` 与 `dsh --help`，把 codex 的无人值守参数形态写进 `codex.js`；dsh 的发现记入 `docs/adapters-notes.md`（Task 4 用）
- [ ] **Step 4: 实现 `src/prompt.js`、`src/adapters/index.js`、`src/adapters/codex.js`**
- [ ] **Step 5: 运行确认通过** — `node --test tests/`
- [ ] **Step 6: Commit** — `git commit -m "feat: adapter contract, prompt builder, codex adapter"`

### Task 4: cursor-agent / dsh / claude 适配器

**Files:**
- Create: `src/adapters/cursor.js`, `src/adapters/dsh.js`, `src/adapters/claude.js`
- Modify: `src/adapters/index.js`（注册三个适配器）
- Test: `tests/adapters.test.js`（追加）

**Interfaces:**
- Produces: 同 `Adapter` 契约，三枚适配器：
  - `cursor.js`：`name='cursor'`, `appNames=['Cursor']`，调 `cursor-agent`（无人值守 `-p`，help 校准）
  - `dsh.js`：`name='dsh'`, `appNames=['DeepSeek Harness']`，调 `dsh`（headless 子命令按 Task 3 记录的 help 发现校准）
  - `claude.js`：`name='claude'`, `appNames=['Claude']`，调 `claude -p`（help 校准）
- 每个 buildCommand 返回结构与 codex 一致；`listAdapters()` 顺序 `['codex','cursor','dsh','claude']`

- [ ] **Step 1: 写失败测试**（对每个 name 断言 `cmd`、args 含其无人值守旗标、timeoutMs 透传；`test_adapters_registered` 断言 listAdapters 四个名字）
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 逐家 `--help` 校准参数**（`cursor-agent --help`、`dsh --help`、`claude --help`），发现记入 `docs/adapters-notes.md`
- [ ] **Step 4: 实现三个适配器并在 index.js 注册**
- [ ] **Step 5: 运行确认通过**
- [ ] **Step 6: Commit** — `git commit -m "feat: cursor/dsh/claude adapters"`

### Task 5: Runner（dispatch / status / log / 超时）

**Files:**
- Create: `src/runner.js`
- Test: `tests/runner.test.js`

**Interfaces:**
- Consumes: `store.js`（updateTask）、`workspace.js`（createWorkspace）、`adapters/index.js`（getAdapter）、`prompt.js`（buildPrompt）
- Produces: `runner.js` 导出
  - `dispatch(task: Task) → Promise<Task>`：写 `prompt.md`（buildPrompt 落盘到 taskDir）、createWorkspace、spawn 适配器命令（cwd=workspace，stdout/stderr 合并追加 `<taskDir>/run.log`），status:'running'；**vr 包裹**：`taskDir/refs/` 含图片且适配器 `supportsVr` 时以 `vr` 前缀包裹命令（看图编码，形态按 `vr --help` 实施时校准）；进程退出 → status:'done'（exit 0）或 'rejected'（非 0，原因记 meta.lastError）；超 `timeoutMs` → kill，status:'timeout'
  - `dispatchFeedback(task: Task, message: string) → Promise<Task>`：round+1；round > maxRounds → status:'escalated' 直接返回；否则把 message 追加进 `meta.feedbackHistory[]` 后同 dispatch
  - `status(task: Task) → {status: string, round: number, running: boolean}`
  - `readLog(id: string, tail?: number) → string`
- 进程管理：`child_process.spawn(cmd, args, {detached:false})`，子进程 pid 记入 `meta.pid`；dispatch 返回即后台运行（内部 Promise 不阻塞调用方，但测试可 await 完成信号——导出 `waitForTask(id, timeoutMs?) → Promise<Task>` 供测试与 MCP 用）

- [ ] **Step 1: 写失败测试**（用假适配器：`node -e "..."` 脚本，注册进 adapters 模拟成功/失败/卡死三种行为）
  - `test_dispatch_runs_and_completes`：假适配器 sleep 0.1s 写文件 → waitForTask 后 status='done'，run.log 非空
  - `test_dispatch_nonzero_exit_marks_rejected`：脚本 exit 1 → status='rejected'
  - `test_dispatch_timeout_kills_process`：脚本 sleep 60、timeoutMs=500 → status='timeout'，进程不存在（`process.kill(pid,0)` 抛错）
  - `test_vr_wraps_when_refs_images`：refs/ 放一张 png + supportsVr 适配器 → spawn 命令带 `vr` 前缀；无图或 supportsVr=false 不包裹
  - `test_feedback_increments_round_and_reruns`：dispatchFeedback 后 round=1、prompt.md 含意见
  - `test_feedback_escalates_after_max_rounds`：round 2 时 dispatchFeedback → status='escalated'，无新进程
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现 `src/runner.js`**
- [ ] **Step 4: 运行确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat: background runner with timeout and feedback loop"`

### Task 6: 验收引擎（test / diff / accept / feedback 语义）

**Files:**
- Create: `src/accept.js`
- Test: `tests/accept.test.js`

**Interfaces:**
- Consumes: `workspace.js` 的 `diffSummary`、`store.js`、`runner.js` 的 `dispatchFeedback`
- Produces: `accept.js` 导出
  - `runTests(task: Task) → {ok: boolean, exitCode: number, tail: string}`（在 task.workspace 执行 `task.testCommand`（shell），捕获输出尾部 2000 字符；无 testCommand → `{ok:true, exitCode:0, tail:'(no testCommand)'}`）
  - `report(task: Task) → string`：拼验收报告（round、测试结果、diffSummary、requirements/acceptance 清单），落 `<taskDir>/result.md` 并返回。acceptance 条目按前缀分两段：`[UI]` 开头 → "界面验收（需截图核对）"段（列 `evidence/` 下已有截图文件名供核对），其余 → "功能验收"段
  - `acceptTask(id: string, note: string) → Task`：status:'passed'，note 记入 meta.verdict
  - `rejectTask(id: string, message: string) → Promise<Task>`：内部调 dispatchFeedback（写手意见）
- 语义：`report` 中 diffSummary 为空时必须显式输出"⚠ 无改动"一行（Review Focus 1 的落点）

- [ ] **Step 1: 写失败测试**
  - `test_run_tests_ok_and_fail`：testCommand 分别为 `node -e "process.exit(0)"` 与 `exit 1`，断言 ok/tail
  - `test_report_includes_diff_and_requirements`：报告含文件名、"验收标准"与每条 acceptance 文本
  - `test_accept_warns_on_empty_diff`：无改动时报告含 `⚠ 无改动`
  - `test_report_groups_ui_acceptance`：acceptance 含 `[UI]`/`[功能]` 条目时报告分"界面验收/功能验收"两段，UI 段列出 `evidence/` 下截图文件名
  - `test_reject_dispatches_feedback`：rejectTask 后 task.round 增 1、status 回 'running'
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现 `src/accept.js`**
- [ ] **Step 4: 运行确认通过**
- [ ] **Step 5: Commit** — `git commit -m "feat: acceptance engine with test run, diff report, accept/reject"`

### Task 7: CLI 入口

**Files:**
- Create: `bin/ccu.js`, `src/cli.js`, `src/desktop.js`, `src/config.js`, `src/agents.js`
- Test: `tests/cli.test.js`

**Interfaces:**
- Consumes: 以上全部模块
- Produces: `bin/ccu.js`（`#!/usr/bin/env node`，转发 `src/cli.js`）
- 命令（`cli.js` 解析 `process.argv`，无框架）：
  - `ccu dispatch [--agent <n>] --repo <path> --title <t> --req <r> [--req ...] --accept <a> [--accept ...] --test <cmd> [--timeout <ms>]` → 建任务+派发，打印 task id；`--agent` 缺省 `codex`（默认 codex 编码，点名覆盖）
  - `ccu status <id>` / `ccu log <id> [--tail N]` / `ccu test <id>` / `ccu diff <id>` / `ccu report <id>`
  - `ccu accept <id> --note <text>` / `ccu feedback <id> -m <text>`
  - `ccu merge <id>` → `workspace.mergeTask`（仅 passed 可合并，合并回主分支后提示可清理 worktree）
  - `ccu open <id>` → `desktop.js` 的 `openTask(id)`：`execFile('open', ['-a', adapter.appNames[0], task.workspace])`
  - `ccu agents` → `agents.js` 的 `listAgentCards()`：读 `~/.ccu/agents.json`（不存在则从 `src/agents.default.json` 拷贝初始化），打印 agent 清单（名称/CLI/桌面 app 名）
  - `ccu serve` → 转发 Task 8 的 `mcp.js`
- `config.js`：`loadConfig()` 读 `<CCU_HOME>/config.json`，缺省 `{maxRounds:2, timeoutMs:1800000}`

- [ ] **Step 1: 写失败测试**（`tests/cli.test.js` 用 `execFileSync(process.execPath, ['bin/ccu.js', ...])` 子进程跑真命令，CCU_HOME 指临时目录，假适配器经 `CCU_FAKE_AGENT=1` 环境变量启用）
  - `test_dispatch_and_status_roundtrip`：dispatch 后拿到 id，status 输出含 `done`
  - `test_agents_lists_four`：`ccu agents` 输出含 codex/cursor/dsh/claude 与各自桌面 app 名（无能力/分工字段）
  - `test_open_invokes_macos_open`：mock `child_process.execFileSync` 不可用（子进程隔离）——改为 `CCU_DRY_OPEN=1` 时 desktop.js 只打印命令不执行，断言输出含 `open -a`
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现 `src/cli.js`、`bin/ccu.js`、`src/desktop.js`、`src/config.js`、`src/agents.js`、`src/agents.default.json`**（纯注册表：`{codex:{appNames:['ChatGPT'],supportsVr:true}, cursor:{appNames:['Cursor'],supportsVr:false}, dsh:{appNames:['DeepSeek Harness'],supportsVr:false}, claude:{appNames:['Claude'],supportsVr:true}}`，无能力/分工字段）
- [ ] **Step 4: 运行确认通过**；另跑一次手验 `CCU_HOME=/tmp/ccu-smoke bin/ccu.js dispatch --agent codex ...`（真实 codex 一次冒烟，可选）
- [ ] **Step 5: Commit** — `git commit -m "feat: CLI entry with dispatch/status/accept/feedback/open/agents"`

### Task 8: MCP server（`ccu serve`）

**Files:**
- Create: `src/mcp.js`
- Modify: `src/cli.js`（`serve` 子命令接线）
- Test: `tests/mcp.test.js`

**Interfaces:**
- Consumes: `runner.js`、`accept.js`、`desktop.js`、`agents.js`、`store.js`
- Produces: `mcp.js` 导出 `startMcpServer()`；用 `@modelcontextprotocol/sdk` 的 `Server` + `StdioServerTransport`；工具清单（名称/输入 schema/实现映射）：
  - `ccu_dispatch` → `{agent?, repo, title, requirements[], acceptance[], testCommand, previewCommand?, timeoutMs?}` → runner.dispatch（内部建任务；`agent` 缺省 `codex`）
  - `ccu_status` `{id}` → runner.status + store 状态
  - `ccu_log` `{id, tail?}` → runner.readLog
  - `ccu_report` `{id}` → accept.report
  - `ccu_accept` `{id, note}` → accept.acceptTask
  - `ccu_feedback` `{id, message}` → accept.rejectTask
  - `ccu_merge` `{id}` → workspace.mergeTask（passed 才可合并）
  - `ccu_open` `{id}` → desktop.openTask
  - `ccu_agents` `{}` → agents.listAgentCards
- MCP 层不做业务校验之外的逻辑（复用核心模块）
- **工具 description 内嵌派发纪律**（Claude Desktop 无 skill，靠 description 教会任何界面的 Claude）：验收标准必填、前端任务必写 `[UI]` 条目与 previewCommand、未点名默认 codex、打回意见必须条目化、任务类型通用（编码/测试/重构/审查）

- [ ] **Step 1: 写失败测试**（不经 stdio：直接调用 mcp.js 内部 `handleTool(name, args)` 纯函数；stdio 传输只做一次连通冒烟）
  - `test_dispatch_tool_creates_and_runs_task`：handleTool('ccu_dispatch', {...}) 后 store 有任务且 done
  - `test_rejects_empty_acceptance`：acceptance [] 时返回 isError 结果
  - `test_feedback_tool_feeds_back`：handleTool('ccu_feedback') 后 round 增 1
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现 `src/mcp.js`**（`handleTool` 独立于传输，`startMcpServer` 只做注册+stdio）
- [ ] **Step 4: 运行确认通过**；手验 `echo '{"jsonrpc":"2.0",...}'` 或用 `claude mcp` 实际连一次（可选）
- [ ] **Step 5: Commit** — `git commit -m "feat: MCP server exposing ccu_* tools"`

### Task 9: Claude Code 集成 + 端到端

**Files:**
- Create: `skill/AIC-CONTROL.md`, `scripts/register-mcp.sh`, `README.md`
- Test: `tests/e2e.test.js`

**Interfaces:**
- Produces: `skill/AIC-CONTROL.md`：指挥 skill 正文（触发语"派给/让…做"、任务书模板含验收标准、**前端任务必须写 `[UI]` 验收条目与 previewCommand 并截图核对**、打回必须带条目化意见、**派发目标由用户点名，未点名默认 codex（不按能力分流）**、**用户给的图/设计文档落 `<taskDir>/refs/` 并在任务书引用，界面验收对照原图**、`ccu agents` 仅查注册清单、自动返工≤2 轮后人工裁决、可选 `ccu open` 旁观）
- Produces: `scripts/register-mcp.sh`：幂等注册 `ccu serve` 到**两处**——`~/.claude.json`（Claude Code）与 `~/Library/Application Support/Claude/claude_desktop_config.json`（Claude Desktop，文件不存在则跳过并提示）；各自编辑 `mcpServers.ccu`，已存在则跳过，打印结果
- Produces: `README.md`：安装（`npm link` 或 `node bin/ccu.js`）、注册、一次完整使用示例

- [ ] **Step 1: 写失败测试**（`tests/e2e.test.js`）
  - `test_e2e_dispatch_accept_flow`：临时 git 仓库 + 假适配器（改一个文件后 exit 0）→ dispatch → waitForTask → report 含 diff → acceptTask → status='passed' → mergeTask → base 分支含改动
  - `test_e2e_reject_roundtrip`：假适配器不改文件 → report 含 `⚠ 无改动` → rejectTask → round=1 且 prompt.md 含意见
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现三个文件**（register-mcp.sh 用 `node -e` 做 JSON 编辑亦可，避免依赖 jq）
- [ ] **Step 4: 运行确认通过**；全量 `node --test tests/` 全绿
- [ ] **Step 5: 手工验收**：跑 `scripts/register-mcp.sh`，在 Claude Code 里说"把 xxx 派给 cursor"走通一轮真实派发（真实 agent 冒烟，用户在场确认）
- [ ] **Step 6: Commit** — `git commit -m "feat: Claude Code skill, MCP registration, e2e"`
