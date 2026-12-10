# Agent CLI 无人值守参数校准笔记

> 实施时以各家 `--help` 实际输出为准。校准日期：2026-12-10。

## codex（`codex exec --help`）

- 形态：`codex exec [OPTIONS] [PROMPT]`
- PROMPT 不传或用 `-` 时从 stdin 读；prompt 内联位置参数即可
- 适配器调用：`codex exec "<prompt全文>"`

## dsh（`dsh --help`）

- 形态：`dsh [--profile] <name> [options] [app-args...]`
- 无人值守：`dsh headless "<prompt>"` —— answer one task, print the result, and exit
- 适配器调用：`dsh headless "<prompt全文>"`

## cursor-agent / claude

- 待 Task 3 后续步骤校准（`cursor-agent --help`、`claude --help`）
