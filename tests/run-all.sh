#!/usr/bin/env bash
# Run the full local acceptance suite: engineering gates, Rust unit tests,
# feature integration scenarios, performance budget and artifact smoke.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# 验收门：全量验收只在用户验收通过后、由用户明确要求或准备合并/发布时运行。
# 改完代码先停下交用户验收；用户确认后带 MIRADOR_USER_ACCEPTED=1 运行。
if [ "${MIRADOR_USER_ACCEPTED:-0}" != "1" ]; then
  cat >&2 <<'EOF'
[验收门] 全量验收默认不在改完代码后自动运行：请先停下交用户验收本次改动。
用户验收通过并明确要求全量验收（或准备合并/发布）后，再运行：
  MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh
EOF
  exit 2
fi

# 全量验收固定日志：默认写到仓库根 .logs/run-all.log（已在 .gitignore 排除），
# 终端仍实时输出；需要换位置时可用 MIRADOR_RUN_ALL_LOG 覆盖。
LOG_FILE="${MIRADOR_RUN_ALL_LOG:-$ROOT/.logs/run-all.log}"
mkdir -p "$(dirname "$LOG_FILE")"
exec > >(tee "$LOG_FILE") 2>&1
printf 'log: %s\n' "$LOG_FILE"
STARTED_AT=$(date +%s)

section() {
  local now
  now=$(date +%s)
  if [ -n "${LAST_SECTION_START:-}" ]; then
    printf '  (%ss)\n' "$((now - LAST_SECTION_START))"
  fi
  printf '\n== %s ==\n' "$1"
  LAST_SECTION_START=$now
}

section "web typecheck"
npm --prefix web run typecheck

section "rust fmt"
cargo fmt --all --check

section "rust clippy"
cargo clippy --all-targets --locked --features test-support -- -D warnings

section "rust tests"
cargo test --locked --features test-support

section "feature traceability"
node tests/check-feature-map.mjs

section "doc consistency"
node tests/check-doc-consistency.mjs

section "source contracts"
node tests/check-source-contracts.mjs

section "architecture rules"
node tests/check-architecture.mjs

section "test harness selftest"
node tests/support/harness-selftest.mjs

section "arch-index selftest"
node tools/graph/arch-index/selftest.mjs

section "doc links"
node tests/check-doc-links.mjs

section "doc drift"
node tests/check-doc-drift.mjs

section "css baseline"
node tests/check-css-baseline.mjs

section "js baseline"
node tests/check-js-baseline.mjs

section "code standards"
node tests/check-code-standards.mjs

section "dependency audit"
cargo audit
cargo deny check advisories licenses bans sources

section "build release binary"
cargo build --release --locked --quiet

section "feature integration suites"
if [ -n "${MIRADOR_FEATURE_JOBS:-}" ]; then
  node tests/run-feature.mjs --jobs "$MIRADOR_FEATURE_JOBS"
else
  node tests/run-feature.mjs
fi

section "baseline probe 111"
node tests/baseline-probe.mjs --profile=111

section "source performance"
node tests/perf-source.mjs

section "artifact smoke"
bash tests/smoke-artifact.sh target/release/mirador

if [ -n "${LAST_SECTION_START:-}" ]; then
  printf '  (%ss)\n' "$(( $(date +%s) - LAST_SECTION_START ))"
fi
printf '\ntotal time: %ss\n' "$(( $(date +%s) - STARTED_AT ))"
printf '\nALL LOCAL CHECKS PASSED\n'
