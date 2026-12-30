#!/bin/bash
# CLI 回归 macOS 入口：使用仓库已有 Node，不额外依赖 jq、Python 或 GNU 工具。
set -euo pipefail
SCRIPT_DIR="$(dirname "${BASH_SOURCE[0]}")"
exec node "$SCRIPT_DIR/cli-verify-macos.cjs" "$@"
