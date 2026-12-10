#!/usr/bin/env bash
# 幂等注册 ccu serve 到 Claude Code 与 Claude Desktop 的 MCP 配置
set -euo pipefail
BIN="$(cd "$(dirname "$0")/.." && pwd)/bin/ccu.js"

node - "$BIN" <<'EOF'
const fs = require('fs');
const path = require('path');
const os = require('os');
const bin = process.argv[2];
const entry = { command: process.execPath, args: [bin, 'serve'] };
const targets = [
  path.join(os.homedir(), '.claude.json'),
  path.join(os.homedir(), 'Library/Application Support/Claude/claude_desktop_config.json'),
];
for (const t of targets) {
  if (!fs.existsSync(t)) {
    console.log(`跳过（文件不存在）: ${t}`);
    continue;
  }
  const j = JSON.parse(fs.readFileSync(t, 'utf8') || '{}');
  j.mcpServers = j.mcpServers || {};
  if (j.mcpServers.ccu) {
    console.log(`已存在，跳过: ${t}`);
    continue;
  }
  j.mcpServers.ccu = entry;
  fs.writeFileSync(t, JSON.stringify(j, null, 2));
  console.log(`已注册 ccu serve → ${t}`);
}
EOF

SKILL_SRC="$(cd "$(dirname "$0")/.." && pwd)/skill/CCU-CONTROL.md"
SKILL_DST="$HOME/.claude/skills/ccu-control/SKILL.md"
if [ -f "$SKILL_SRC" ] && [ ! -f "$SKILL_DST" ]; then
  mkdir -p "$(dirname "$SKILL_DST")"
  cp "$SKILL_SRC" "$SKILL_DST"
  echo "已安装指挥 skill → $SKILL_DST"
fi
