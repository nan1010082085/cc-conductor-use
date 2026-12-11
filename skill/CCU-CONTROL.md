---
name: ccu-control
description: 通过 ccu（cc-conductor-use）把编码/测试/重构任务派发给 codex/cursor/dsh/claude 并验收合并。当用户说"派给 codex"、"让 dsh 做"、"派个 agent 编码"，或需求设计收敛后要拆解派发执行时使用。
---

# ccu 指挥手册（派活 + 验收）

## 何时派发

- 用户点名（"派给 cursor"、"让 codex 做"）→ 立即按点名派发
- 设计与边界收敛后 → 自动拆解成任务逐单派发（编码/测试/重构/审查都可派）
- **派发目标：用户点名优先；未点名默认 codex（不按能力擅自分流）**。`ccu agents` 只是注册清单查询

## 任务书模板（dispatch 参数即任务书）

```
title: <一句话目标>
requirements:            # 要求，逐条
  1. …
acceptance:              # 验收标准，逐条，必填！
  1. [功能] …
  2. [UI] …              # 前端任务必须有 [UI] 条目
testCommand: npm test    # 验收测试命令
previewCommand: npm run dev   # 含 [UI] 条目时必填
```

## 纪律（硬规则）

1. **acceptance 必填**，逐条可核对；没有验收标准不派发
2. **前端/UI 任务必须写 `[UI]` 验收条目 + previewCommand**，验收时跑起前端逐条截图核对，截图存 `evidence/`
3. **用户给的图/设计文档落 `<taskDir>/refs/`** 并在任务书引用；界面验收对照原图（refs 有图时派发自动走 vr 看图编码）
4. **打回意见必须条目化**：每条指出哪个验收标准未达标，UI 问题附截图路径
5. **自动返工 ≤2 轮**，超限 `escalated` 停机，把三轮档案摆给用户裁决
6. **验收通过（功能+界面双过）后直接 `ccu merge` 合并回主分支**，不逐单等用户
7. 想让用户旁观时 `ccu open`（桌面端只看不干）

## 通道（操作 agent 的正确姿势）

- `ccu_channel_create` 开持续会话 → `ccu_channel_send` 反复发消息（第 2 轮起自动会话续接，不开新会话）→ `ccu_channel_log` 看 transcript
- 任务打回也是通道追问（同一会话，agent 记得前文）；改需求/追问细节直接 send，不要重开任务
- 需要真正"操作 agent"（中途改指令、追问、加需求）时用通道，一次性任务才用 dispatch

## 工具对应

`ccu_dispatch` → 派发 | `ccu_status`/`ccu_log` → 监控 | `ccu_report` → 验收材料
`ccu_accept` / `ccu_feedback` → 验收结论 | `ccu_merge` → 合并 | `ccu_open` → 旁观 | `ccu_agents` → 清单
`ccu_channel_create/send/log` → 持续会话通道（操作 agent）
