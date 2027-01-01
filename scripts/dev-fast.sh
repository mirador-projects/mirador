#!/usr/bin/env bash
# 本地快速开发循环：秒级静态门禁 + 受影响的功能集成与 Rust 单测；不替代全量 run-all。
# 用法：bash scripts/dev-fast.sh [feature-id|category ...] [--build]
#   例：bash scripts/dev-fast.sh BRW-10
#       bash scripts/dev-fast.sh browse
#       bash scripts/dev-fast.sh BRW-10 --build   # 先做 release 构建（集成用 target/release/mirador）
# 环境：MIRADOR_DEV_JOBS（默认 2）；MIRADOR_DEV_SKIP_GATES=1 跳过静态门禁。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
STARTED_AT=$SECONDS

DO_BUILD=0
ARGS=()
for arg in "$@"; do
  case "$arg" in
    --build) DO_BUILD=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) ARGS+=("$arg") ;;
  esac
done

step() { printf '\n== %s ==\n' "$1"; }

if [ "${MIRADOR_DEV_SKIP_GATES:-0}" != "1" ]; then
  step 'static gates (fast)'
  npm --prefix web run typecheck
  cargo fmt --all --check
  node tests/check-feature-map.mjs
  node tests/check-source-contracts.mjs
  node tests/support/harness-selftest.mjs
  node tests/check-doc-links.mjs
  node tests/check-css-baseline.mjs
  node tests/check-js-baseline.mjs
  node tests/check-code-standards.mjs
fi

if [ "$DO_BUILD" = "1" ]; then
  step 'release build (target/release/mirador)'
  cargo build --release --locked
fi

# feature id prefix → Cargo unit test target
categories=()
for arg in "${ARGS[@]:-}"; do
  [ -z "$arg" ] && continue
  case "$arg" in
    runtime|settings|plugins|security|browse|markdown|source|encoding|archives|media|export|ui|delivery)
      categories+=("$arg") ;;
    RUN-*) categories+=(runtime) ;;
    SET-*) categories+=(settings) ;;
    PLG-*) categories+=(plugins) ;;
    SEC-*) categories+=(security) ;;
    BRW-*) categories+=(browse) ;;
    MD-*) categories+=(markdown) ;;
    SRC-*) categories+=(source) ;;
    ENC-*) categories+=(encoding) ;;
    ARC-*) categories+=(archives) ;;
    MED-*) categories+=(media) ;;
    EXP-*) categories+=(export) ;;
    UI-*) categories+=(ui) ;;
    DLV-*) categories+=(delivery) ;;
  esac
done

if [ "${#ARGS[@]}" -gt 0 ]; then
  if [ "${#categories[@]}" -gt 0 ]; then
    for cat in $(printf '%s\n' "${categories[@]}" | awk 'NF' | sort -u); do
      step "cargo test --test unit_${cat}"
      cargo test --test "unit_${cat}" --locked
    done
  fi
  if [ ! -x target/release/mirador ]; then
    echo 'target/release/mirador 不存在；先运行 `cargo build --release --locked` 或加 --build' >&2
    exit 1
  fi
  step "feature integration: ${ARGS[*]}"
  node tests/run-feature.mjs "${ARGS[@]}" --jobs "${MIRADOR_DEV_JOBS:-2}"
else
  echo; echo '未指定 feature/category；仅跑静态门禁。例：bash scripts/dev-fast.sh BRW-10'
fi

echo
echo "quick loop done in $((SECONDS - STARTED_AT))s. 下一步：停下交用户验收（AGENTS.md 验收门）；验收通过后按需运行 MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh。"
