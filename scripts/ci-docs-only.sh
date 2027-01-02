#!/usr/bin/env bash
# CI docs-only classifier.
# Reads newline-separated changed file paths from stdin. Exits 0 when every
# changed path is documentation-only: any *.md, anything under docs/, or fixture
# data under tests/fixtures/. Code, tests, scripts, workflow and config files
# stay on the full CI path. Empty input keeps full CI.
set -euo pipefail

changed="$(cat)"
if [ -z "$changed" ]; then
  echo "no changed files; keeping full CI" >&2
  exit 1
fi

while IFS= read -r path; do
  [ -n "$path" ] || continue
  case "$path" in
    docs/*|tests/fixtures/*|*.md) ;;
    *) exit 1 ;;
  esac
done <<< "$changed"
