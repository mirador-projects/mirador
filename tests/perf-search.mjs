#!/usr/bin/env node
// Streaming performance benchmark for global search (BRW-10 / BRW-11 / BRW-12).
//
// One streaming NDJSON API, no pagination/cursor/result-limit/budget/all, no
// 100-char query / 2 MiB file / 200-line / 240-char snippet limits: content
// hits are one matched physical line each (kind=line, complete text, first
// match href/locate), name hits stay file/dir rows. Two temporary roots:
//   - small: 1,006 ordinary files (1,000 bulk files in 10 dirs, hidden/generated
//     dirs searched like the directory listing, a >2 MiB file matched on line 1,
//     a match after 2 MiB of earlier content on line 2, and a 260-line file
//     whose every line matches) for complete content/name streams and dir hits;
//   - many: 5,200 real small files, every one matching name and content, to
//     prove there is no 5,000-file auto stop, to sample progress heartbeats over
//     time, and to abort a client mid-stream.
// Measures real HTTP streams against the release binary, prints one
// summary: ... line, and exits 1 if an observable contract is violated.
// There are no hidden limits or tight machine-dependent thresholds.
//
// Usage: node tests/perf-search.mjs
//        MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs
//        MIRADOR_BIN=target/release/mirador node tests/perf-search.mjs

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SMALL_FILES = 1006;
const MULTILINE_LINES = 260;
const SMALL_CONTENT_HITS = 268;
const MANY_FILES = 5200;
const PROGRESS_STEPS = [500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];
const TWO_MIB = 2 * 1024 * 1024;

function findBinary() {
  if (process.env.MIRADOR_BIN) return process.env.MIRADOR_BIN;
  const release = join(REPO, "target/release/mirador");
  if (existsSync(release) && process.env.MIRADOR_PERF_NO_BUILD === "1") return release;
  const built = spawnSync("cargo", ["build", "--release", "--locked", "--quiet"], { cwd: REPO, stdio: "inherit" });
  if (built.status !== 0) throw new Error("cargo build --release --locked failed");
  return release;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitHttp(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      // still starting
    }
    await sleep(100);
  }
  return false;
}

// Server process RSS in KiB via ps (macOS/Linux); null when unavailable.
function serverRssKb(pid) {
  try {
    const out = spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" });
    if (out.status !== 0) return null;
    const value = Number.parseInt(out.stdout.trim(), 10);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function searchUrl(base, rootName, query, scope, extra = "") {
  const scopeParam = scope ? "&scope=" + scope : "";
  return base + "/" + rootName + "/_search?__mirador=search&q=" + encodeURIComponent(query) + scopeParam + extra;
}

// Read one NDJSON stream incrementally, timing when events arrive.
async function streamSearch(url, { abortAfterHits = 0 } = {}) {
  const started = performance.now();
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/x-ndjson" } });
  const meta = {
    status: response.status,
    contentType: response.headers.get("content-type") || "",
    cacheControl: response.headers.get("cache-control") || "",
    nosniff: response.headers.get("x-content-type-options") || "",
    contentLength: response.headers.get("content-length"),
    transferEncoding: response.headers.get("transfer-encoding") || "",
    contentEncoding: response.headers.get("content-encoding") || "identity",
  };
  const events = [];
  let hits = 0;
  let firstHitMs = null;
  let abortMs = null;
  let aborted = false;
  const progressTimes = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const handleLine = (line, now) => {
    const event = JSON.parse(line);
    events.push(event);
    if (event.type === "hit") {
      hits += 1;
      if (firstHitMs === null) firstHitMs = now;
      if (abortAfterHits > 0 && hits >= abortAfterHits) {
        abortMs = now;
        aborted = true;
      }
    } else if (event.type === "progress") {
      progressTimes.push(now);
    }
  };
  try {
    while (!aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      const now = performance.now() - started;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line) handleLine(line, now);
        if (aborted) break;
      }
    }
  } catch (error) {
    if (!aborted || error?.name !== "AbortError") throw error;
  }
  if (aborted) {
    // Client abort: cancel the body stream and abort the request so the server
    // sees the closed connection mid-stream (no done event is received).
    await reader.cancel().catch(() => {});
    controller.abort();
  }
  const elapsedMs = performance.now() - started;
  if (!aborted) {
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer.trim(), performance.now() - started);
  }
  const done = events.find((event) => event.type === "done") || null;
  const hitEvents = events.filter((event) => event.type === "hit");
  const progressEvents = events.filter((event) => event.type === "progress");
  return { meta, events, done, hits, hitEvents, progressEvents, firstHitMs, progressTimes, abortMs, aborted, elapsedMs };
}

// Validate the single-stream contract: NDJSON headers, chunked framing (no
// Content-Length), hit/progress/done event shapes, one final complete done and
// no removed pagination/budget/all fields anywhere. Content items must be the
// six-field line item; name items keep the entry fields with empty lines.
function validateStream(result, expected) {
  const problems = [];
  const { meta, events, done, hits, progressEvents } = result;
  const progressValues = progressEvents.map((event) => event.scannedFiles);
  if (meta.status !== 200) problems.push("status=" + meta.status);
  if (meta.contentType !== "application/x-ndjson; charset=utf-8") problems.push("content-type=" + meta.contentType);
  if (meta.cacheControl !== "no-store") problems.push("cache-control=" + meta.cacheControl);
  if (meta.nosniff !== "nosniff") problems.push("nosniff=" + meta.nosniff);
  if (meta.contentLength !== null) problems.push("content-length=" + meta.contentLength);
  if (done === null) {
    problems.push("missing done event");
  } else {
    if (events[events.length - 1] !== done) problems.push("done is not the last event");
    if (done.stop !== "complete") problems.push("done.stop=" + done.stop);
    if (done.scannedFiles !== expected.scannedFiles) problems.push("done.scannedFiles=" + done.scannedFiles + " expected=" + expected.scannedFiles);
    if (typeof done.tookMs !== "number" || done.tookMs < 0) problems.push("done.tookMs=" + done.tookMs);
    const doneKeys = Object.keys(done).sort().join(",");
    if (doneKeys !== "scannedFiles,stop,tookMs,type") problems.push("done keys=" + doneKeys);
  }
  if (hits !== expected.hits) problems.push("hits=" + hits + " expected=" + expected.hits);
  if (JSON.stringify(progressValues) !== JSON.stringify(expected.progress)) problems.push("progress=" + JSON.stringify(progressValues) + " expected=" + JSON.stringify(expected.progress));
  for (const event of events) {
    if (!["hit", "progress", "done"].includes(event.type)) problems.push("unexpected event type " + event.type);
    for (const forbidden of ["items", "hasMore", "nextCursor", "partial", "nextOffset", "has_more", "next_cursor", "query_too_long"]) {
      if (forbidden in event) problems.push("event carries removed field " + forbidden);
    }
    if (event.type === "hit") {
      const item = event.item;
      const itemKeys = Object.keys(item).sort().join(",");
      if (expected.scope === "content") {
        if (itemKeys !== "href,kind,line,locate,path,text") problems.push("line item keys=" + itemKeys);
        if (item.kind !== "line") problems.push("line item kind=" + item.kind);
        if (!Number.isInteger(item.line) || item.line < 1) problems.push("line item line=" + item.line);
        if (typeof item.text !== "string") problems.push("line item text type=" + typeof item.text);
        if (typeof item.locate !== "boolean") problems.push("line item locate type=" + typeof item.locate);
        if (typeof item.href !== "string") problems.push("line item href type=" + typeof item.href);
      } else {
        if (itemKeys !== "href,kind,lineCount,lines,path,pathMatch") problems.push("entry item keys=" + itemKeys);
        if (item.lineCount !== 0) problems.push("entry item lineCount=" + item.lineCount);
        if (!Array.isArray(item.lines) || item.lines.length !== 0) problems.push("entry item lines=" + JSON.stringify(item.lines));
        if (item.pathMatch !== true) problems.push("entry item pathMatch=" + item.pathMatch);
      }
    }
  }
  const detail = "hits=" + hits + " scanned=" + done?.scannedFiles + " events=" + events.length + " progress=" + JSON.stringify(progressValues);
  return { ok: problems.length === 0, detail: problems.length > 0 ? problems.join("; ") + " | " + detail : detail };
}

async function main() {
  const binary = findBinary();
  const tmp = await mkdtemp(join(tmpdir(), "mirador-perf-search-"));
  const smallRoot = join(tmp, "small");
  const manyRoot = join(tmp, "many");
  const bulk = join(smallRoot, "bulk");
  await mkdir(bulk, { recursive: true });
  await mkdir(manyRoot, { recursive: true });
  await mkdir(join(smallRoot, ".hidden"), { recursive: true });
  await mkdir(join(smallRoot, "node_modules"), { recursive: true });
  // small: 1,000 bulk files across 10 dirs; only file-005 in dirs 0..2 match.
  for (let d = 0; d < 10; d++) {
    const dir = join(bulk, "dir-" + String(d).padStart(2, "0"));
    await mkdir(dir, { recursive: true });
    const batch = [];
    for (let f = 0; f < 100; f++) {
      const body = f === 5 && d < 3
        ? "padding line\nneedle-token 全局搜索基准 line " + d + "-" + f + "\nlast line\n"
        : "padding line " + d + "-" + f + "\nordinary content without the marker\n";
      batch.push(writeFile(join(dir, "file-" + String(f).padStart(3, "0") + ".txt"), body));
    }
    await Promise.all(batch);
  }
  await writeFile(join(smallRoot, "hidden-ok.txt"), "needle-token hidden file is searchable\n");
  await writeFile(join(smallRoot, ".hidden", "secret.txt"), "needle-token hidden dir is searchable\n");
  await writeFile(join(smallRoot, "node_modules", "dep.txt"), "needle-token generated dir is searchable\n");
  // > 2 MiB (below the 20M default --max-preview): still searched; line 1 hit.
  await writeFile(join(smallRoot, "huge-needle-token-file.txt"), "needle-token\n" + "x".repeat(TWO_MIB + 64));
  // Match on line 2, after more than 2 MiB of earlier content.
  await writeFile(join(smallRoot, "late-needle-token.txt"), "a".repeat(TWO_MIB) + "\nneedle-token late line\n");
  // 260 matching lines in one file: no 200-line truncation, full text each.
  let multiline = "";
  for (let i = 1; i <= MULTILINE_LINES; i++) multiline += "needle-token line " + i + "\n";
  await writeFile(join(smallRoot, "multiline-needle-token.txt"), multiline);
  // many: 5,200 real small files; every one matches name ("n-") and content ("entry").
  const batch = [];
  for (let i = 0; i < MANY_FILES; i++) {
    batch.push(writeFile(join(manyRoot, "n-" + String(i).padStart(5, "0") + ".txt"), "entry " + i + "\n"));
    if (batch.length >= 200) {
      await Promise.all(batch);
      batch.length = 0;
    }
  }
  await Promise.all(batch);

  const port = await freePort();
  const base = "http://127.0.0.1:" + port;
  const server = spawn(binary, [
    "run", "perf-search",
    "--root", "small:" + smallRoot,
    "--root", "many:" + manyRoot,
    "--host", "127.0.0.1", "--port", String(port),
  ], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, MIRADOR_CONFIG_DIR: join(tmp, "config") },
  });
  server.stderr.on("data", () => {});
  let failed = 0;
  const check = (label, ok, detail) => {
    if (!ok) failed += 1;
    console.log("  " + (ok ? "\x1b[32mok\x1b[0m  " : "\x1b[31mFAIL\x1b[0m") + " " + label + ": " + detail);
  };
  const checkStream = (label, result, expected) => {
    const verdict = validateStream(result, expected);
    check(label, verdict.ok, verdict.detail);
  };
  const fmt = (ms) => (ms === null || ms === undefined ? "n/a" : Math.round(ms) + "ms");
  try {
    if (!(await waitHttp(base + "/"))) throw new Error("server did not start");
    const rssBaseline = serverRssKb(server.pid);

    // 1) small: complete content stream (1,006 ordinary files, 268 line hits).
    const smallContent = await streamSearch(searchUrl(base, "small", "needle-token", "content"));
    checkStream("small content stream contract", smallContent, { scope: "content", hits: SMALL_CONTENT_HITS, scannedFiles: SMALL_FILES, progress: [500, 1000] });
    const expectedSmallHits = [
      [".hidden/secret.txt", 1],
      ["bulk/dir-00/file-005.txt", 2],
      ["bulk/dir-01/file-005.txt", 2],
      ["bulk/dir-02/file-005.txt", 2],
      ["hidden-ok.txt", 1],
      ["huge-needle-token-file.txt", 1],
      ["late-needle-token.txt", 2],
    ];
    for (let i = 1; i <= MULTILINE_LINES; i++) expectedSmallHits.push(["multiline-needle-token.txt", i]);
    expectedSmallHits.push(["node_modules/dep.txt", 1]);
    const actualSmallHits = smallContent.hitEvents.map((event) => event.item.path + ":" + event.item.line);
    const wantedSmallHits = expectedSmallHits.map(([path, line]) => path + ":" + line);
    check(
      "small content line hits in walk order (hidden/generated dirs, >2 MiB files, 260-line file)",
      JSON.stringify(actualSmallHits) === JSON.stringify(wantedSmallHits),
      "hits=" + actualSmallHits.length + " first=" + actualSmallHits[0] + " last=" + actualSmallHits[actualSmallHits.length - 1],
    );
    const smallTypes = smallContent.events.map((event) => event.type);
    const expectedSmallTypes = ["hit", "hit", "hit", "hit", "progress", "progress"];
    for (let i = 0; i < SMALL_CONTENT_HITS - 4; i++) expectedSmallTypes.push("hit");
    expectedSmallTypes.push("done");
    check(
      "small content heartbeats at 500 and 1000 files after 4 hits, then remaining lines",
      JSON.stringify(smallTypes) === JSON.stringify(expectedSmallTypes),
      "types(head)=" + smallTypes.slice(0, 10).join(",") + " total=" + smallTypes.length,
    );
    const smallHitByPathLine = (path, line) => smallContent.events.find((event) => event.type === "hit" && event.item.path === path && event.item.line === line)?.item ?? null;
    const hugeHit = smallHitByPathLine("huge-needle-token-file.txt", 1);
    check(
      ">2 MiB file is searched and hit (complete line, source anchor, locate=true)",
      hugeHit !== null &&
        hugeHit.kind === "line" &&
        hugeHit.text === "needle-token" &&
        hugeHit.href === "/small/huge-needle-token-file.txt#L1C1-12" &&
        hugeHit.locate === true,
      JSON.stringify(hugeHit),
    );
    const lateHit = smallHitByPathLine("late-needle-token.txt", 2);
    check(
      "a match after 2 MiB of earlier content is found on line 2 (no truncation)",
      lateHit !== null &&
        lateHit.text === "needle-token late line" &&
        lateHit.href === "/small/late-needle-token.txt#L2C1-12" &&
        lateHit.locate === true,
      JSON.stringify(lateHit),
    );
    const multilineHits = smallContent.hitEvents
      .filter((event) => event.item.path === "multiline-needle-token.txt")
      .map((event) => event.item);
    check(
      "260-line file is not truncated (all 260 line hits, full text, ascending, source anchors)",
      multilineHits.length === MULTILINE_LINES &&
        multilineHits.every((item, index) =>
          item.line === index + 1 &&
          item.text === "needle-token line " + (index + 1) &&
          item.href === "/small/multiline-needle-token.txt#L" + (index + 1) + "C1-12" &&
          item.locate === true),
      "count=" + multilineHits.length + " first=" + multilineHits[0]?.line + " last=" + multilineHits[multilineHits.length - 1]?.line,
    );
    check(
      "small content stream is chunked without content-length",
      smallContent.meta.contentLength === null && smallContent.meta.transferEncoding.includes("chunked"),
      "content-length=" + String(smallContent.meta.contentLength) + " transfer-encoding=" + smallContent.meta.transferEncoding + " content-encoding=" + smallContent.meta.contentEncoding,
    );
    check(
      "small content first hit and total latency (<= 3000ms / <= 5000ms)",
      smallContent.firstHitMs !== null &&
        smallContent.firstHitMs <= 3000 &&
        smallContent.elapsedMs <= 5000 &&
        smallContent.done !== null &&
        smallContent.done.tookMs <= 5000,
      "firstHit=" + fmt(smallContent.firstHitMs) + " total=" + fmt(smallContent.elapsedMs) + " tookMs=" + smallContent.done?.tookMs,
    );

    const smallName = await streamSearch(searchUrl(base, "small", "needle-token", "name"));
    checkStream("small name stream contract", smallName, { scope: "name", hits: 3, scannedFiles: SMALL_FILES, progress: [500, 1000] });
    const smallNamePaths = smallName.hitEvents.map((event) => event.item.path);
    check(
      "small name ranks the three name matches after heartbeats",
      JSON.stringify(smallNamePaths) === JSON.stringify(["huge-needle-token-file.txt", "late-needle-token.txt", "multiline-needle-token.txt"]) &&
        smallName.events[0].type === "progress" &&
        smallName.events[1].type === "progress" &&
        smallName.events[2].type === "hit",
      "paths=" + smallNamePaths.join(","),
    );
    const smallNameFirst = smallName.hitEvents[0]?.item ?? null;
    check(
      "small name scope item shape is unchanged (pathMatch, lineCount 0, empty lines, parent href)",
      smallNameFirst !== null &&
        smallNameFirst.kind === "file" &&
        smallNameFirst.pathMatch === true &&
        smallNameFirst.lineCount === 0 &&
        smallNameFirst.lines.length === 0 &&
        smallNameFirst.href === "/small/",
      JSON.stringify(smallNameFirst),
    );
    check(
      "small name first hit and total latency (<= 5000ms)",
      smallName.firstHitMs !== null && smallName.firstHitMs <= 5000 && smallName.elapsedMs <= 5000 && smallName.done !== null && smallName.done.tookMs <= 5000,
      "firstHit=" + fmt(smallName.firstHitMs) + " total=" + fmt(smallName.elapsedMs) + " tookMs=" + smallName.done?.tookMs,
    );

    const smallDirs = await streamSearch(searchUrl(base, "small", "node_modules", "name"));
    checkStream("small name directory hits", smallDirs, { scope: "name", hits: 2, scannedFiles: SMALL_FILES, progress: [500, 1000] });
    const dirSummary = smallDirs.hitEvents
      .map((event) => event.item)
      .map((item) => item.kind + ":" + item.path + "->" + item.href + ":" + item.pathMatch + ":" + item.lineCount + ":" + item.lines.length)
      .join(" ");
    check(
      "directory names are ranked name hits with parent-directory hrefs",
      dirSummary === "dir:node_modules->/small/:true:0:0 file:node_modules/dep.txt->/small/node_modules/:true:0:0",
      "items=" + dirSummary,
    );
    const contentDirs = await streamSearch(searchUrl(base, "small", "node_modules", "content"));
    checkStream("small content scope excludes directories and path-only rows", contentDirs, { scope: "content", hits: 0, scannedFiles: SMALL_FILES, progress: [500, 1000] });

    // 2) many: 5,200 matching files stream to completion (no 5,000-file stop).
    const manyContent = await streamSearch(searchUrl(base, "many", "entry", "content"));
    checkStream("many content completes without a 5,000-file stop", manyContent, { scope: "content", hits: MANY_FILES, scannedFiles: MANY_FILES, progress: PROGRESS_STEPS });
    check(
      "many content event count = 5,200 line hits + 10 heartbeats + done",
      manyContent.events.length === MANY_FILES + PROGRESS_STEPS.length + 1,
      "events=" + manyContent.events.length,
    );
    const manyContentPaths = manyContent.hitEvents.map((event) => event.item.path);
    check(
      "many content emits every file's line in walk order",
      manyContentPaths.length === MANY_FILES &&
        manyContentPaths[0] === "n-00000.txt" &&
        manyContentPaths[MANY_FILES - 1] === "n-05199.txt",
      "first=" + manyContentPaths[0] + " last=" + manyContentPaths[MANY_FILES - 1],
    );
    const manyItemsOk = manyContent.hitEvents.every((event, index) => {
      const item = event.item;
      return item.kind === "line" &&
        item.line === 1 &&
        item.text === "entry " + index &&
        item.href === "/many/n-" + String(index).padStart(5, "0") + ".txt#L1C1-5" &&
        item.locate === true;
    });
    check(
      "many content line items keep full text and first-match href",
      manyItemsOk,
      "checked=" + manyContent.hitEvents.length,
    );
    let seenHits = 0;
    let heartbeatOrderOk = true;
    for (const event of manyContent.events) {
      if (event.type === "hit") seenHits += 1;
      if (event.type === "progress" && seenHits !== event.scannedFiles - 1) heartbeatOrderOk = false;
    }
    check(
      "many content heartbeat fires after counting the 500th file, before its line hit",
      heartbeatOrderOk,
      "each progress event precedes the hit of its file",
    );
    const progressCurve = manyContent.progressTimes.map((ms) => Math.round(ms));
    const curveMonotonic =
      progressCurve.length === PROGRESS_STEPS.length &&
      progressCurve.every((ms, index) => index === 0 || ms >= progressCurve[index - 1] - 1) &&
      progressCurve[progressCurve.length - 1] <= Math.ceil(manyContent.elapsedMs);
    check(
      "many content progress timing curve is monotonic and inside the stream",
      curveMonotonic,
      "progressMs=[" + progressCurve.join(",") + "] total=" + fmt(manyContent.elapsedMs),
    );
    check(
      "many content first hit and total latency (<= 3000ms / <= 15000ms)",
      manyContent.firstHitMs !== null &&
        manyContent.firstHitMs <= 3000 &&
        manyContent.elapsedMs <= 15000 &&
        manyContent.done !== null &&
        manyContent.done.tookMs <= 15000,
      "firstHit=" + fmt(manyContent.firstHitMs) + " total=" + fmt(manyContent.elapsedMs) + " tookMs=" + manyContent.done?.tookMs,
    );

    const manyName = await streamSearch(searchUrl(base, "many", "n-", "name"));
    checkStream("many name completes without a 5,000-file stop", manyName, { scope: "name", hits: MANY_FILES, scannedFiles: MANY_FILES, progress: PROGRESS_STEPS });
    const manyNamePaths = manyName.hitEvents.map((event) => event.item.path);
    check(
      "many name ranks all 5,200 matches and emits heartbeats first",
      manyNamePaths.length === MANY_FILES &&
        manyNamePaths[0] === "n-00000.txt" &&
        manyNamePaths[MANY_FILES - 1] === "n-05199.txt" &&
        manyName.events[0].type === "progress" &&
        manyName.events[PROGRESS_STEPS.length - 1].type === "progress" &&
        manyName.events[PROGRESS_STEPS.length].type === "hit",
      "events=" + manyName.events.length + " first=" + manyNamePaths[0] + " last=" + manyNamePaths[MANY_FILES - 1],
    );
    check(
      "many name first hit and total latency (<= 10000ms / <= 15000ms)",
      manyName.firstHitMs !== null &&
        manyName.firstHitMs <= 10000 &&
        manyName.elapsedMs <= 15000 &&
        manyName.done !== null &&
        manyName.done.tookMs <= 15000,
      "firstHit=" + fmt(manyName.firstHitMs) + " total=" + fmt(manyName.elapsedMs) + " tookMs=" + manyName.done?.tookMs,
    );

    // 3) Client abort mid-stream: read 5 line hits, then cancel the body stream
    // and abort the request. Measure the response latency up to the abort; the
    // server must keep serving complete streams afterwards. (The early scan stop
    // itself is asserted at the Rust scan layer with a sink whose stopped()
    // flips, see tests/unit/browse/_search_streaming.rs, because HTTP buffering
    // hides how far the server walk got.)
    const aborted = await streamSearch(searchUrl(base, "many", "entry", "content"), { abortAfterHits: 5 });
    check(
      "client abort after 5 line hits drops the stream without a done event",
      aborted.aborted === true &&
        aborted.hits === 5 &&
        aborted.done === null &&
        aborted.abortMs !== null &&
        aborted.abortMs <= 5000,
      "hits=" + aborted.hits + " abortAfter=" + fmt(aborted.abortMs) + " done=" + (aborted.done === null ? "none" : "present") + " total=" + fmt(aborted.elapsedMs),
    );
    const healthAfterAbort = await streamSearch(searchUrl(base, "small", "needle-token", "content"));
    checkStream("server still serves a complete stream after the client abort", healthAfterAbort, { scope: "content", hits: SMALL_CONTENT_HITS, scannedFiles: SMALL_FILES, progress: [500, 1000] });

    // Memory: server RSS via ps when available; otherwise report unmeasured.
    const rssAfterAbort = serverRssKb(server.pid);
    const nodeRssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const rssText = rssAfterAbort === null ? "unmeasured" : (rssAfterAbort / 1024).toFixed(1) + "MB";
    check(
      "server RSS stays bounded while streaming (<= 2048 MB) or is unmeasured",
      rssAfterAbort === null || rssAfterAbort <= 2 * 1024 * 1024,
      rssAfterAbort === null ? "ps RSS unavailable on this platform: unmeasured" : "baseline=" + (rssBaseline === null ? "n/a" : (rssBaseline / 1024).toFixed(1) + "MB") + " after=" + rssText + " nodeRss=" + nodeRssMb + "MB",
    );

    // 4) Removed legacy API shapes are rejected as JSON 400; long queries accept.
    const empty = await fetch(searchUrl(base, "small", "   ", ""));
    const emptyBody = await empty.json();
    check(
      "empty query JSON 400",
      empty.status === 400 && emptyBody.error === "empty_query" && (empty.headers.get("content-type") || "").startsWith("application/json"),
      "HTTP " + empty.status + " body=" + JSON.stringify(emptyBody),
    );
    const allScope = await fetch(searchUrl(base, "small", "needle-token", "all"));
    const allScopeBody = await allScope.json();
    check(
      "removed scope=all is JSON 400 invalid_scope",
      allScope.status === 400 && allScopeBody.error === "invalid_scope",
      "HTTP " + allScope.status + " body=" + JSON.stringify(allScopeBody),
    );
    const longQuery = "q".repeat(120);
    const longReply = await fetch(searchUrl(base, "small", longQuery, "content"));
    const longText = await longReply.text();
    const longEvents = longText.trim().split("\n").map((line) => JSON.parse(line));
    check(
      "queries longer than 100 chars stream normally (no query_too_long)",
      longReply.status === 200 &&
        (longReply.headers.get("content-type") || "").startsWith("application/x-ndjson") &&
        !longText.includes("query_too_long") &&
        longEvents[longEvents.length - 1]?.type === "done",
      "HTTP " + longReply.status + " events=" + longEvents.length,
    );

    console.log(
      "\nsummary: small content hits=" + smallContent.hits +
        " (huge>2MiB=" + (hugeHit !== null) + " lateAfter2MiB=" + (lateHit !== null) + " multilineLines=" + multilineHits.length + ")" +
        " scanned=" + smallContent.done?.scannedFiles +
        " events=" + smallContent.events.length +
        " firstHit=" + fmt(smallContent.firstHitMs) +
        " total=" + fmt(smallContent.elapsedMs) +
        " tookMs=" + smallContent.done?.tookMs +
        "; small name hits=" + smallName.hits +
        " firstHit=" + fmt(smallName.firstHitMs) +
        " total=" + fmt(smallName.elapsedMs) +
        "; dirs=" + smallDirs.hits + " contentDirs=" + contentDirs.hits +
        "; many content hits=" + manyContent.hits +
        " scanned=" + manyContent.done?.scannedFiles +
        " events=" + manyContent.events.length +
        " firstHit=" + fmt(manyContent.firstHitMs) +
        " total=" + fmt(manyContent.elapsedMs) +
        " tookMs=" + manyContent.done?.tookMs +
        " progressMs=[" + progressCurve.join(",") + "]" +
        "; many name hits=" + manyName.hits +
        " firstHit=" + fmt(manyName.firstHitMs) +
        " total=" + fmt(manyName.elapsedMs) +
        "; abort hits=" + aborted.hits + " abortAfter=" + fmt(aborted.abortMs) +
        " healthHits=" + healthAfterAbort.hits +
        "; longQueryEvents=" + longEvents.length +
        "; rss=" + rssText + " nodeRss=" + nodeRssMb + "MB",
    );
  } finally {
    server.kill("SIGKILL");
    await sleep(200);
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
  if (failed > 0) process.exit(1);
  console.log("\nsearch streaming benchmarks passed");
}

main().catch((error) => { console.error(error.stack || error.message); process.exit(2); });
