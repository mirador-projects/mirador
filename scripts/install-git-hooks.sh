#!/usr/bin/env bash
# 安装仓库自带的 git hooks（post-commit/post-merge/post-rewrite）。
#
# git hooks 不随仓库分发，每个 clone 需要跑一次。
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [ ! -d scripts/git-hooks ]; then
  echo "找不到 scripts/git-hooks/" >&2
  exit 1
fi

chmod +x scripts/git-hooks/*

current="$(git config --get core.hooksPath || true)"
if [ -n "$current" ] && [ "$current" != "scripts/git-hooks" ]; then
  echo "注意：core.hooksPath 原本指向 '$current'，将被覆盖。" >&2
fi

git config core.hooksPath scripts/git-hooks

echo "已设置 core.hooksPath = scripts/git-hooks"
echo "post-merge 会在合并或 git pull 后检查 target/debug（阈值 2 GB）；post-commit/post-merge/post-rewrite 会后台运行 repowise update。"
echo "MIRADOR_NO_AUTO_CLEAN=1 只关闭清理，不关闭 Repowise 更新；MIRADOR_CLEAN_THRESHOLD_MB 调整清理阈值。"
echo "关闭 hooks：git config --unset core.hooksPath"
