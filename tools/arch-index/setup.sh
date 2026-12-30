#!/usr/bin/env bash
# 一键准备本地索引环境（幂等）。用法：bash tools/arch-index/setup.sh [--quick]
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
QUICK=0
[ "${1:-}" = "--quick" ] && QUICK=1

say() { printf '\n== %s ==\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

say '检查工具'
command -v node >/dev/null || fail '缺少 node（需要 Node 22+）'
node -e "const [maj]=process.versions.node.split('.').map(Number); if (maj < 22) { console.error('需要 Node 22+，当前 ' + process.version); process.exit(1); }"
command -v ccc >/dev/null || fail '缺少 ccc；请先安装 cocoindex-code[full]（uv tool install --upgrade "cocoindex-code[full]"）'
mkdir -p .cocoindex_code/architecture

say 'CocoIndex 全局设置'
PROJECT_CONFIG_EXISTED=0
if [ -f .cocoindex_code/settings.yml ]; then PROJECT_CONFIG_EXISTED=1; fi
if [ ! -f "$HOME/.cocoindex_code/global_settings.yml" ]; then
  echo '未找到全局设置，执行 ccc init（非 TTY 下默认本地 embedding；需要已安装 full extra）'
  ccc init
fi

if [ "$PROJECT_CONFIG_EXISTED" = "0" ] || [ "${FORCE_CONFIG:-0}" = "1" ]; then
  cp tools/arch-index/cocoindex.settings.yml .cocoindex_code/settings.yml
  echo '已写入项目索引范围 .cocoindex_code/settings.yml'
else
  echo '保留已有 .cocoindex_code/settings.yml（FORCE_CONFIG=1 可覆盖为模板）'
fi

say 'CocoIndex 语义索引（增量）'
ccc index

if [ "$QUICK" = "0" ]; then
  say 'Rust SCIP'
  if ! command -v rust-analyzer >/dev/null; then
    rustup component add rust-analyzer
  fi
  rust-analyzer scip . --output .cocoindex_code/rust.scip --exclude-vendored-libraries
  say 'TypeScript SCIP'
  (cd web && npx --yes @sourcegraph/scip-typescript@0.6.2 index --output ../.cocoindex_code/web.scip --no-progress-bar)
else
  echo '跳过 SCIP 重新生成（--quick）'
fi

SCIP_BIN="${SCIP_BIN:-}"
if [ -z "$SCIP_BIN" ]; then
  if [ -x "$HOME/.cache/scip-cli/bin/scip" ]; then SCIP_BIN="$HOME/.cache/scip-cli/bin/scip"; elif command -v scip >/dev/null; then SCIP_BIN="$(command -v scip)"; fi
fi
if [ -z "$SCIP_BIN" ]; then
  echo '未找到 scip CLI（构建关系库用于读取 .scip JSON）。尝试安装 scip-cli 并下载二进制...'
  if command -v uv >/dev/null; then
    uv tool install scip-cli >/dev/null 2>&1 || true
    if command -v scip-cli >/dev/null; then
      echo '将运行一次 scip-cli reindex 以触发 scip 二进制下载（Rust，约 40s；TS 首次较慢可跳过）'
      scip-cli reindex || true
    fi
  fi
fi
if [ -z "$SCIP_BIN" ] && [ -x "$HOME/.cache/scip-cli/bin/scip" ]; then SCIP_BIN="$HOME/.cache/scip-cli/bin/scip"; fi
if [ -z "$SCIP_BIN" ]; then
  fail '仍缺少 scip CLI；请安装 scip-cli 后执行 scip-cli reindex，或从 https://github.com/scip-code/scip/releases 安装并设置 SCIP_BIN'
fi
export SCIP_BIN

say '构建架构关系库'
node tools/arch-index/build.mjs

say '完成'
echo 'AI 入口：.cocoindex_code/architecture/ARCHITECTURE_INDEX.md'
echo '查询示例：node tools/arch-index/query.mjs stats'
