# 架构健康快照（SCIP 静态线索）

生成时间：2026-12-30T16:29:15.488Z

> 来源：`scip-cli analyze` 对 Rust 与 TS 查询索引的分析。属于静态线索：文件环可能是 barrel/re-export，dead exports 可能漏 require/dynamic import，test-only 也可能是同文件调用；每条结论都要回到源码/规范/测试核对。
> 刷新索引：仓库根 `scip-cli reindex`（Rust）；`cd web && scip-cli reindex`（TS，首次较慢）。重新生成：`node tools/graph/arch-index/health.mjs`。

## Rust（仓库根）

```bash
scip-cli analyze --limit 20 --per-check-limit 4
```

```text
=== [high] Cycles (file dependencies) ===
Warn: remaining cycles may be barrel re-exports. Confirm the listed files before refactoring.
src/archive.rs <-> src/archive/extract.rs
src/offline.rs <-> src/offline/rewrite.rs
src/plugin.rs <-> src/plugin/discovery.rs
src/plugin.rs <-> src/plugins/mod.rs
… truncated (raise --limit or --per-check-limit)

=== [high] Dead exports (no in-file or external use) ===
Warn: SCIP misses require()/default exports; empty rdeps is not unused. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
main  loc=92  (build.rs)
main  loc=47  (examples/golden.rs)

=== [high] Dead files (no importers) ===
Warn: SCIP often has no import edge (named import, barrel, require). Shebang, package.json main/bin/scripts (incl. dist→src), index.html script src, and monorepo packages are entrypoints. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
build.rs
examples/golden.rs

=== [high] Stale types (no external consumers) ===
(none)

=== [medium] Same-file only (in-file use, not exported) ===
Warn: in-file only in SCIP — callers may be unindexed. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
scalar_settings!  loc=90  (src/settings.rs)
text_default!  loc=7  (src/limits.rs)

=== [low] Bottlenecks (fan-in x fan-out) ===
AppState  score=4425  loc=25  fan_in=59  fan_out=75  (src/server.rs)
app  score=3375  loc=24  fan_in=45  fan_out=75  (src/server.rs)
[AppState]new  score=1875  loc=3  fan_in=25  fan_out=75  (src/server.rs)
RuntimeSettings  score=975  loc=9  fan_in=13  fan_out=75  (src/server.rs)
… truncated (raise --limit or --per-check-limit)

=== [low] Hotspots (most referenced) ===
app  refs=126  files=45  (src/server.rs)
AppState  refs=111  files=60  (src/server.rs)
RootSet  refs=68  files=36  (src/roots.rs)
StoredSettings  refs=51  files=18  (src/settings.rs)
… truncated (raise --limit or --per-check-limit)

=== [low] One-line exports (tiny exported functions) ===
Warn: short exports are not always worth inlining — confirm the row is a pointless shim. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
save_stored_to  loc=3  delegate→acquire_lock  body=save_stored_to_if_revision(path, settings, None)  (src/settings.rs)
runtime_lock_held  loc=3  delegate→acquire_lock  body=lock_held(lock_path)  (src/instance.rs)
… truncated (raise --limit or --per-check-limit)

=== [note] Output truncated ===
global --limit reached; later checks skipped (raise --limit)
```

## TypeScript（web/）

```bash
scip-cli analyze --limit 20 --per-check-limit 3
```

```text
=== [high] Cycles (file dependencies) ===
(none)

=== [high] Dead exports (no in-file or external use) ===
(none)

=== [high] Dead files (no importers) ===
Warn: SCIP often has no import edge (named import, barrel, require). Shebang, package.json main/bin/scripts (incl. dist→src), index.html script src, and monorepo packages are entrypoints. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
src/app.ts
src/format/worker-core.ts
src/format/worker-java.ts

=== [high] Stale types (no external consumers) ===
(none)

=== [medium] Same-file only (in-file use, not exported) ===
(none)

=== [low] Bottlenecks (fan-in x fan-out) ===
Window  score=136  loc=3  fan_in=4  fan_out=34  (src/shell/app-shell.ts)
SaveOutcome  score=112  loc=10  fan_in=2  fan_out=56  (src/islands/settings-session.ts)
SaveSuccessOutcome  score=112  loc=1  fan_in=2  fan_out=56  (src/islands/settings-session.ts)
… truncated (raise --limit or --per-check-limit)

=== [low] Hotspots (most referenced) ===
IslandCleanup  refs=52  files=20  (src/types.ts)
pushLayer  refs=23  files=9  (src/ui/layers.ts)
showToast  refs=17  files=6  (src/utils.ts)
… truncated (raise --limit or --per-check-limit)

=== [low] One-line exports (tiny exported functions) ===
Warn: short exports are not always worth inlining — confirm the row is a pointless shim. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
saveThemeMode  loc=3  delegate→readPref  body=savePref(THEME_KEY, mode)  (src/theme.ts)
blockEndOf  loc=4  delegate→contentFamily  (src/format/conservative.ts)

=== [low] Single-importer files (one inbound file) ===
Warn: only one SCIP importer — barrels and dynamic imports are often missing. Rows tagged [test-only] have no production importers in the index. Verify each row: rg -F STEM  (STEM = basename of the (...) path, no extension; ignore hits in that same file)
src/format.ts  importer=src/islands/source.ts
src/format/equivalence.ts  importer=src/format/content.ts
src/islands/appearance.ts  importer=src/islands.ts
… truncated (raise --limit or --per-check-limit)

=== [low] Test-only consumers (index may miss same-file calls) ===
(none)

=== [low] Top coupling (file pairs) ===
src/islands/settings-session.ts  <->  src/islands/settings-controller.ts  shared=28
src/islands/settings-fields.ts  <->  src/islands/settings-session.ts  shared=16
src/islands/export/assets.ts  <->  src/islands/export/standalone.ts  shared=14
… truncated (raise --limit or --per-check-limit)
```
