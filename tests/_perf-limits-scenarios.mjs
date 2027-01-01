// Scenario runners, tables and qualification gates for tests/perf-limits.mjs.

import net from "node:net";
import {
  httpRequest,
  summarize,
  summarizeByKind,
  summarizeByCategory,
  recordsOfCategory,
  createAgentPool,
  runViewBackground,
  runOpenLoop,
  MIXED_WEIGHTS,
} from "./_perf-limits-kit.mjs";

const num = (opts, key) => Number(opts[key]);

// Background requests that finished around the burst window (burst starts ~1s
// after the background loop; include a short tail so the last burst requests
// are covered). Whole-window stats are still reported alongside.
function duringBurst(background, tasksDurationMs) {
  const from = 900;
  const to = 1000 + tasksDurationMs + 500;
  const filter = (record) => record.atMs != null && record.atMs >= from && record.atMs <= to;
  return {
    view: summarize(recordsOfCategory(background.records.filter(filter), "view")),
    nav: summarize(recordsOfCategory(background.records.filter(filter), "nav")),
  };
}

// ---------------------------------------------------------------- baseline

export async function runBaseline({ ctx, workload, opts, mainAgent }) {
  const manifest = opts.manifestData;
  const urls = workload.urls;
  const samples = Math.max(1, num(opts, "baseline-samples"));
  const timeoutMs = num(opts, "task-timeout") * 1000;
  const records = [];
  const sanity = [];
  const record = (entry) => {
    if (entry) records.push(entry);
    return entry;
  };
  const measure = async (kind, run, count = samples, warmup = 1) => {
    for (let i = 0; i < warmup; i++) await run();
    for (let i = 0; i < count; i++) record({ ...(await run()), kind });
  };
  await measure("page.doc", () => workload.runPage(mainAgent, "page.doc", manifest.pages.doc));
  await measure("page.source", () => workload.runPage(mainAgent, "page.source", manifest.pages.source));
  await measure("page.dir", () => workload.runPage(mainAgent, "page.dir", manifest.pages.bigDir));
  await measure("page.root", () => workload.runPage(mainAgent, "page.root", ""));
  await measure("asset", () => workload.runAsset(mainAgent), Math.max(samples, workload.assets.length));
  await measure("nav.root", () => workload.runNavRoot(mainAgent), 3);
  await measure("nav.dir", () => workload.runNavDir(mainAgent, manifest.pages.bigDir), 3);
  await measure("pageApi.doc", () => workload.runPageApiDoc(mainAgent), 3);
  await measure("pageApi.dir", () => workload.runPageApiDir(mainAgent), 3);
  await measure("search.content", () => workload.runSearchTask(mainAgent, timeoutMs), 3, 1);
  await measure("search.name", () => workload.runSearchTask(mainAgent, timeoutMs, { scope: "name", query: manifest.search.nameQuery }), 2, 1);
  for (const kind of ["folder", "offline"]) {
    const warm = await workload.runPackageTask(mainAgent, kind, timeoutMs);
    if (warm.prepare) record(warm.prepare);
    if (warm.download) record(warm.download);
    for (let i = 0; i < 3; i++) {
      const result = await workload.runPackageTask(mainAgent, kind, timeoutMs);
      if (result.prepare) record(result.prepare);
      if (result.download) record(result.download);
    }
  }
  await measure("download.file", () => workload.runDownload(mainAgent, manifest.download.file), 3);
  await measure("download.archive", () => workload.runDownload(mainAgent, manifest.download.archive), 2);
  const archive0 = manifest.archives.pool[0];
  for (const fresh of manifest.archives.pool.slice(0, 3)) record(await workload.runArchiveFirst(mainAgent, fresh));
  await workload.runArchiveCached(mainAgent, archive0, "", "archive.cached");
  for (let i = 0; i < samples; i++) record(await workload.runArchiveCached(mainAgent, archive0, "", "archive.cached"));
  for (let i = 0; i < 3; i++) record(await workload.runArchiveCached(mainAgent, archive0, "docs/doc-000.md", "archive.entry"));
  // Data/routing sanity: marker in an archive entry and the nested archive route.
  const markerRes = await httpRequest(urls.archive(archive0.rel, "README.md"), { agent: mainAgent, collect: true, timeoutMs });
  const markerBody = markerRes.body ? markerRes.body.toString("utf8") : "";
  const markerOk = markerRes.status === 200 && markerBody.includes("archive-marker: " + archive0.marker);
  sanity.push({ name: "archive-marker", ok: markerOk, detail: "GET " + urls.archive(archive0.rel, "README.md") + " status=" + markerRes.status + " marker=" + markerBody.includes("archive-marker: " + archive0.marker) });
  const nested = manifest.archives.nested;
  const outerRes = await httpRequest(urls.archive(nested.rel), { agent: mainAgent, collect: true, timeoutMs });
  const innerRes = await httpRequest(urls.archive(nested.innerArchive), { agent: mainAgent, collect: true, timeoutMs });
  const innerDocRes = await httpRequest(urls.page(nested.innerEntry), { agent: mainAgent, collect: true, timeoutMs });
  const innerBody = innerDocRes.body ? innerDocRes.body.toString("utf8") : "";
  const nestedOk = outerRes.status === 200 && innerRes.status === 200 && innerDocRes.status === 200 && innerBody.includes(nested.innerMarker);
  sanity.push({ name: "nested-archive", ok: nestedOk, detail: "outer=" + outerRes.status + " inner=" + innerRes.status + " doc=" + innerDocRes.status + " marker=" + innerBody.includes(nested.innerMarker) });
  return { records, sanity, byKind: summarizeByKind(records), byCategory: summarizeByCategory(records) };
}

// ---------------------------------------------------------------- mixed

export async function runMixed({ workload, opts, agentPool, heavyAgentPool = null, mainSampler }) {
  const tps = num(opts, "tps");
  const durationSec = num(opts, "duration");
  const timeoutMs = num(opts, "task-timeout") * 1000;
  const mark = mainSampler ? mainSampler.mark() : null;
  // View traffic keeps its own browser-like sockets; heavy tasks (archive,
  // search, package, download) use a separate pool so a slow heavy response
  // never head-of-line blocks an ordinary page request on the client side.
  const load = await runOpenLoop({ workload, agentPool, heavyAgentPool, tps, durationMs: durationSec * 1000, weights: MIXED_WEIGHTS, seed: 0x51ed, timeoutMs });
  const server = mainSampler && mark ? mainSampler.range(mark) : null;
  const tracker = workload.archiveTracker;
  return {
    targetTps: tps,
    durationSec,
    logicalRequests: load.logicalRequests,
    httpRequests: load.records.length,
    dropped: load.dropped,
    achievedTps: load.scheduledTps,
    scheduledMs: load.scheduledMs,
    drainMs: load.drainMs,
    elapsedMs: load.elapsedMs,
    peakInFlight: load.peakInFlight,
    peakSockets: load.peakSockets,
    archiveIntent: {
      firstDispatched: tracker.firstDispatched,
      cachedDispatched: tracker.cachedDispatched,
      fallbackFirst: tracker.fallbackFirst,
      recentFirstPicks: tracker.recentFirst.length,
      cachedCandidates: tracker.cachedCandidates.length,
    },
    byKind: summarizeByKind(load.records),
    byCategory: summarizeByCategory(load.records),
    server,
  };
}

// ---------------------------------------------------------------- sweep

async function runSweepPoint({ workload, opts, sweepValue, category, archives, bgTps, windowMs, timeoutMs, mainSampler }) {
  const bgAgents = createAgentPool(Math.min(num(opts, "clients"), 24), 2);
  const burstAgents = createAgentPool(Math.max(4, Math.min(16, sweepValue)), 8);
  const mark = mainSampler ? mainSampler.mark() : null;
  const backgroundPromise = runViewBackground({
    workload,
    agentPool: bgAgents,
    tps: bgTps,
    durationMs: windowMs,
    seed: 0x7000 + sweepValue * 31 + category.length,
    timeoutMs,
  });
  await new Promise((resolveSleep) => setTimeout(resolveSleep, 1000));
  const burstStart = performance.now();
  let taskResults;
  if (category === "extract") {
    taskResults = await Promise.all(archives.map((archive, i) => workload.runArchiveFirst(burstAgents.pick(i), archive)));
  } else if (category === "search") {
    taskResults = await Promise.all(Array.from({ length: sweepValue }, (_, i) => workload.runSearchTask(burstAgents.pick(i), timeoutMs)));
  } else if (category === "package") {
    taskResults = await Promise.all(Array.from({ length: sweepValue }, (_, i) => workload.runPackageTask(burstAgents.pick(i), i % 2 === 0 ? "folder" : "offline", timeoutMs)));
  } else {
    throw new Error("unknown sweep category " + category);
  }
  const tasksDurationMs = performance.now() - burstStart;
  const background = await backgroundPromise;
  const taskRecords = [];
  if (category === "package") {
    for (const result of taskResults) {
      if (result.prepare) taskRecords.push(result.prepare);
      if (result.download) taskRecords.push(result.download);
    }
  } else {
    for (const result of taskResults) {
      if (result) taskRecords.push(result);
    }
  }
  const server = mainSampler && mark ? mainSampler.range(mark) : null;
  const during = duringBurst(background, tasksDurationMs);
  bgAgents.close();
  burstAgents.close();
  return {
    n: sweepValue,
    category,
    backgroundWindowMs: windowMs,
    tasksDurationMs,
    background: {
      logicalRequests: background.logicalRequests,
      dropped: background.dropped,
      achievedTps: background.scheduledTps,
      drainMs: background.drainMs,
      peakInFlight: background.peakInFlight,
      peakSockets: background.peakSockets,
      view: summarize(recordsOfCategory(background.records, "view")),
      nav: summarize(recordsOfCategory(background.records, "nav")),
      viewDuring: during.view,
      navDuring: during.nav,
    },
    tasks: summarizeByKind(taskRecords),
    server,
  };
}

export async function runSweep({ workload, opts, mainSampler }) {
  const values = String(opts.sweep)
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  if (!values.length) throw new Error("--sweep has no positive integer values");
  const timeoutMs = num(opts, "task-timeout") * 1000;
  const bgTps = num(opts, "background-tps");
  const windowMs = num(opts, "sweep-window") * 1000;
  const archives = opts.manifestData.archives.sweep;
  const needed = values.reduce((sum, value) => sum + value, 0);
  if (archives.length < needed) throw new Error("dataset has " + archives.length + " sweep archives, need " + needed);
  let archiveCursor = 0;
  const extraction = [];
  for (const value of values) {
    const picked = archives.slice(archiveCursor, archiveCursor + value);
    archiveCursor += value;
    extraction.push(await runSweepPoint({ workload, opts, sweepValue: value, category: "extract", archives: picked, bgTps, windowMs, timeoutMs, mainSampler }));
  }
  const search = [];
  for (const value of values) search.push(await runSweepPoint({ workload, opts, sweepValue: value, category: "search", archives: [], bgTps, windowMs, timeoutMs, mainSampler }));
  const pack = [];
  for (const value of values) pack.push(await runSweepPoint({ workload, opts, sweepValue: value, category: "package", archives: [], bgTps, windowMs, timeoutMs, mainSampler }));
  // Same-archive concurrent opens: only one extraction should happen; all openers succeed.
  const sameArchive = opts.manifestData.archives.same;
  const sameAgents = createAgentPool(6, 1);
  const mark = mainSampler ? mainSampler.mark() : null;
  const sameStart = performance.now();
  const sameRecords = await Promise.all(Array.from({ length: 6 }, (_, i) => workload.runArchiveFirst(sameAgents.pick(i), sameArchive)));
  const sameDurationMs = performance.now() - sameStart;
  const cachedAfter = await workload.runArchiveCached(sameAgents.pick(0), sameArchive, "", "archive.cached");
  sameAgents.close();
  return {
    values,
    backgroundTps: bgTps,
    sweepWindowMs: windowMs,
    extraction,
    search,
    package: pack,
    sameArchive: {
      concurrentRequests: 6,
      durationMs: sameDurationMs,
      tasks: summarize(sameRecords),
      cachedAfter: summarize([cachedAfter]),
      server: mainSampler && mark ? mainSampler.range(mark) : null,
    },
  };
}

// ---------------------------------------------------------------- overload

export async function runOverload({ workload, opts, sampler, label, archives, extractCount, searchCount, packageCount, serverMemoryMb }) {
  const timeoutMs = num(opts, "task-timeout") * 1000;
  const bgTps = num(opts, "background-tps");
  const windowMs = num(opts, "overload-window") * 1000;
  const bgAgents = createAgentPool(Math.min(num(opts, "clients"), 24), 2);
  const burstAgents = createAgentPool(Math.max(8, Math.min(20, Math.max(extractCount, searchCount, packageCount))), 8);
  const mark = sampler ? sampler.mark() : null;
  const backgroundPromise = runViewBackground({
    workload,
    agentPool: bgAgents,
    tps: bgTps,
    durationMs: windowMs,
    seed: 0x9000 + label.length,
    timeoutMs,
  });
  await new Promise((resolveSleep) => setTimeout(resolveSleep, 1000));
  const burstStart = performance.now();
  const extractTasks = Array.from({ length: extractCount }, (_, i) => workload.runArchiveFirst(burstAgents.pick(i), archives[i]));
  const searchTasks = Array.from({ length: searchCount }, (_, i) => workload.runSearchTask(burstAgents.pick(i), timeoutMs));
  const packageTasks = Array.from({ length: packageCount }, (_, i) => workload.runPackageTask(burstAgents.pick(i), i % 2 === 0 ? "folder" : "offline", timeoutMs));
  const [extractResults, searchResults, packageResults] = await Promise.all([Promise.all(extractTasks), Promise.all(searchTasks), Promise.all(packageTasks)]);
  const tasksDurationMs = performance.now() - burstStart;
  const background = await backgroundPromise;
  const records = [...extractResults, ...searchResults];
  for (const result of packageResults) {
    if (result.prepare) records.push(result.prepare);
    if (result.download) records.push(result.download);
  }
  const server = sampler && mark ? sampler.range(mark) : null;
  const during = duringBurst(background, tasksDurationMs);
  bgAgents.close();
  burstAgents.close();
  const all503 = records.filter((record) => record.status === 503);
  return {
    label,
    backgroundWindowMs: windowMs,
    tasksDurationMs,
    burstRequests: extractCount + searchCount + packageCount,
    background: {
      logicalRequests: background.logicalRequests,
      dropped: background.dropped,
      achievedTps: background.scheduledTps,
      drainMs: background.drainMs,
      peakInFlight: background.peakInFlight,
      peakSockets: background.peakSockets,
      view: summarize(recordsOfCategory(background.records, "view")),
      nav: summarize(recordsOfCategory(background.records, "nav")),
      viewDuring: during.view,
      navDuring: during.nav,
    },
    tasks: summarizeByKind(records),
    all503: all503.length,
    all503WithRetryAfter2: all503.filter((record) => record.retryAfter === "2").length,
    server,
    memoryLimitMb: serverMemoryMb || null,
  };
}

// ---------------------------------------------------------------- connection

function parseHttpStatus(text) {
  const match = /^HTTP\/1\.[01] (\d{3})/.exec(text);
  return match ? Number(match[1]) : null;
}

function responseComplete(text) {
  const headerEnd = text.indexOf("\r\n\r\n");
  if (headerEnd < 0) return false;
  const head = text.slice(0, headerEnd);
  const lengthMatch = /\r\ncontent-length:\s*(\d+)/i.exec(head);
  if (lengthMatch) return text.length - (headerEnd + 4) >= Number(lengthMatch[1]);
  return /\r\ntransfer-encoding:\s*chunked/i.test(head) && text.endsWith("0\r\n\r\n");
}

function rawConnect(host, port, timeoutMs = 3000) {
  return new Promise((resolveConnect) => {
    const started = performance.now();
    let settled = false;
    let timer = null;
    const socket = net.createConnection({ host, port });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolveConnect({ socket, started, ...result });
    };
    timer = setTimeout(() => finish({ error: "connect-timeout" }), timeoutMs);
    socket.once("connect", () => finish({ connected: true }));
    socket.once("error", (error) => finish({ error: error.code || error.message }));
  });
}

function waitClose(socket, timeoutMs) {
  return new Promise((resolveClose) => {
    let done = false;
    let timer = null;
    const finish = (how, ms) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolveClose({ how, ms });
    };
    const started = performance.now();
    timer = setTimeout(() => finish("timeout", performance.now() - started), timeoutMs);
    socket.once("close", () => finish("closed", performance.now() - started));
    socket.once("error", (error) => finish("error:" + (error.code || error.message), performance.now() - started));
    if (socket.destroyed) finish("closed", performance.now() - started);
  });
}

function exchange(socket, requestText, timeoutMs = 3000) {
  return new Promise((resolveExchange) => {
    const started = performance.now();
    let data = "";
    let settled = false;
    let timer = null;
    const cleanup = () => {
      socket.removeListener("data", onData);
      socket.removeListener("close", onClose);
      socket.removeListener("error", onError);
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      cleanup();
      resolveExchange({ data, durationMs: performance.now() - started, ...result });
    };
    const onData = (chunk) => {
      data += chunk.toString("latin1");
      if (responseComplete(data)) finish({ status: parseHttpStatus(data), complete: true });
    };
    const onClose = () => finish({ status: parseHttpStatus(data), complete: false, closed: true });
    const onError = (error) => finish({ status: parseHttpStatus(data), complete: false, error: error.code || error.message });
    timer = setTimeout(() => finish({ status: parseHttpStatus(data), complete: false, timedOut: true }), timeoutMs);
    socket.on("data", onData);
    socket.once("close", onClose);
    socket.once("error", onError);
    socket.write(requestText);
  });
}

function rawProbe(host, port, requestText, timeoutMs = 2000) {
  return new Promise((resolveProbe) => {
    const started = performance.now();
    let settled = false;
    let timer = null;
    let data = "";
    const socket = net.createConnection({ host, port });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        socket.destroy();
      } catch {}
      resolveProbe({ data, ms: performance.now() - started, ...result });
    };
    timer = setTimeout(() => finish({ kind: "timeout" }), timeoutMs);
    socket.once("connect", () => {
      if (requestText) socket.write(requestText);
    });
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
      if (data.length > 0) finish({ kind: "response", status: parseHttpStatus(data) });
    });
    socket.once("error", (error) => finish({ kind: "error", code: error.code || error.message }));
    socket.once("close", () => finish({ kind: "closed" }));
  });
}

function parseHostPort(base) {
  const url = new URL(base);
  if (url.protocol !== "http:") throw new Error("connection tests need an http:// URL, got " + url.protocol);
  return { host: url.hostname, port: Number(url.port || 80) };
}

export async function runConnection({ connUrl, opts }) {
  const { host, port } = parseHostPort(connUrl);
  const connMax = Math.max(1, Math.floor(num(opts, "conn-max")));
  const readTimeoutMs = num(opts, "read-timeout") * 1000;
  const marginMs = 2500;
  const checks = [];
  const check = (name, pass, detail) => checks.push({ name, status: pass === null ? "skip" : pass ? "pass" : "fail", pass, detail });
  const requestText = "GET / HTTP/1.1\r\nHost: " + host + "\r\nConnection: keep-alive\r\n\r\n";

  // 1) Connection that never sends a complete request header.
  {
    const conn = await rawConnect(host, port, 3000);
    if (!conn.connected) {
      try { conn.socket.destroy(); } catch {}
      check("slow-request-headers", false, "connect failed: " + conn.error);
    } else {
      let received = "";
      conn.socket.on("data", (chunk) => { received += chunk.toString("latin1"); });
      const closed = await waitClose(conn.socket, readTimeoutMs + marginMs);
      const totalMs = performance.now() - conn.started;
      const pass = closed.how.startsWith("closed") && totalMs <= readTimeoutMs + marginMs && totalMs >= readTimeoutMs * 0.6 && received.length === 0;
      check("slow-request-headers", pass, "closed=" + closed.how + " after=" + Math.round(totalMs) + "ms (read timeout " + readTimeoutMs + "ms, bytes=" + received.length + ")");
      try { conn.socket.destroy(); } catch {}
    }
  }
  // 2) Partial request header, then stall.
  {
    const conn = await rawConnect(host, port, 3000);
    if (!conn.connected) {
      try { conn.socket.destroy(); } catch {}
      check("partial-request-headers", false, "connect failed: " + conn.error);
    } else {
      conn.socket.write("GET / HTTP/1.1\r\nHost: " + host + "\r\n");
      let received = "";
      conn.socket.on("data", (chunk) => { received += chunk.toString("latin1"); });
      const closed = await waitClose(conn.socket, readTimeoutMs + marginMs);
      const totalMs = performance.now() - conn.started;
      const pass = closed.how.startsWith("closed") && totalMs <= readTimeoutMs + marginMs && totalMs >= readTimeoutMs * 0.6 && received.length === 0;
      check("partial-request-headers", pass, "closed=" + closed.how + " after=" + Math.round(totalMs) + "ms (read timeout " + readTimeoutMs + "ms, bytes=" + received.length + ")");
      try { conn.socket.destroy(); } catch {}
    }
  }
  // 3) Idle keep-alive connection after a normal response.
  {
    const conn = await rawConnect(host, port, 3000);
    if (!conn.connected) {
      try { conn.socket.destroy(); } catch {}
      check("idle-keepalive-timeout", false, "connect failed: " + conn.error);
    } else {
      const first = await exchange(conn.socket, requestText, 5000);
      if (first.status !== 200 || !first.complete) {
        check("idle-keepalive-timeout", false, "first response status=" + first.status + " complete=" + first.complete);
      } else {
        const closed = await waitClose(conn.socket, readTimeoutMs + marginMs);
        const pass = closed.how.startsWith("closed") && closed.ms <= readTimeoutMs + marginMs && closed.ms >= readTimeoutMs * 0.6;
        check("idle-keepalive-timeout", pass, "closed=" + closed.how + " after=" + Math.round(closed.ms) + "ms (read timeout " + readTimeoutMs + "ms)");
      }
      try { conn.socket.destroy(); } catch {}
    }
  }
  // 4) Fill to max connections, reject one extra, keep established ones working.
  {
    const sockets = [];
    let filled = 0;
    for (let i = 0; i < connMax; i++) {
      const conn = await rawConnect(host, port, 3000);
      if (!conn.connected) break;
      const response = await exchange(conn.socket, "GET / HTTP/1.1\r\nHost: " + host + "\r\nConnection: keep-alive\r\n\r\n", 5000);
      if (response.status !== 200) {
        try { conn.socket.destroy(); } catch {}
        break;
      }
      sockets.push(conn.socket);
      filled += 1;
    }
    if (filled < connMax) {
      check("max-connections-reject", false, "could only establish " + filled + "/" + connMax + " connections before rejection/error");
    } else {
      const extra = await rawProbe(host, port, "GET / HTTP/1.1\r\nHost: " + host + "\r\nConnection: keep-alive\r\n\r\n", 1500);
      const rejected = extra.kind === "closed" || extra.kind === "error" || extra.kind === "timeout" || (extra.kind === "response" && extra.status !== 200);
      check(
        "max-connections-reject",
        rejected,
        "extra connection kind=" + extra.kind + " status=" + (extra.status === undefined ? "none" : extra.status) + " after=" + Math.round(extra.ms) + "ms (max=" + connMax + ")",
      );
      const existing = await exchange(sockets[0], "GET / HTTP/1.1\r\nHost: " + host + "\r\nConnection: keep-alive\r\n\r\n", 5000);
      check(
        "established-connection-unaffected",
        existing.status === 200 && existing.complete,
        "second request on existing connection status=" + existing.status + " complete=" + existing.complete + " after=" + Math.round(existing.durationMs) + "ms",
      );
      for (const socket of sockets) {
        try { socket.destroy(); } catch {}
      }
      await new Promise((resolveSleep) => setTimeout(resolveSleep, 300));
      const after = await rawProbe(host, port, "GET / HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n\r\n", 3000);
      check(
        "release-and-reacquire",
        after.kind === "response" && after.status === 200,
        "after closing idle connections: kind=" + after.kind + " status=" + (after.status === undefined ? "none" : after.status) + " after=" + Math.round(after.ms) + "ms",
      );
    }
  }
  return { connMax, readTimeoutSecs: num(opts, "read-timeout"), checks };
}

// ---------------------------------------------------------------- tables

export function fmtMs(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  if (value >= 1000) return (value / 1000).toFixed(2) + "s";
  return Math.round(value) + "ms";
}

export function fmtMb(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return (value / 1024 / 1024).toFixed(1) + "MB";
}

export function fmtPct(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return (value * 100).toFixed(1) + "%";
}

export function printStatsTable(title, map) {
  console.log("\n== " + title + " ==");
  const columns = [
    ["class", 22],
    ["n", 6],
    ["err", 5],
    ["503", 5],
    ["p50", 9],
    ["p95", 9],
    ["p99", 9],
    ["max", 9],
    ["ttfb50", 9],
    ["first50", 9],
    ["MB/s", 8],
  ];
  console.log(columns.map(([name, width]) => name.padEnd(width)).join(" "));
  for (const [name, stats] of Object.entries(map)) {
    const values = [
      name,
      String(stats.count),
      String(stats.errors),
      String(stats.status503),
      fmtMs(stats.p50),
      fmtMs(stats.p95),
      fmtMs(stats.p99),
      fmtMs(stats.max),
      fmtMs(stats.ttfbP50),
      fmtMs(stats.firstHitP50),
      stats.mbps == null ? "-" : stats.mbps.toFixed(1),
    ];
    console.log(values.map((value, index) => String(value).padEnd(columns[index][1])).join(" "));
  }
}

export function printServer(title, server) {
  if (!server) {
    console.log("  " + title + ": no server sampler (use --container in remote mode or local mode)");
    return;
  }
  console.log(
    "  " +
      title +
      ": samples=" +
      server.samples +
      " rssPeak=" +
      fmtMb(server.peakRssBytes) +
      " anonPeak=" +
      fmtMb(server.peakAnonBytes) +
      " memPeak=" +
      fmtMb(server.peakMemoryBytes) +
      " cpuAvg=" +
      (server.avgCpuPct == null ? "-" : server.avgCpuPct.toFixed(1) + "%") +
      " cpuPeak=" +
      (server.peakCpuPct == null ? "-" : server.peakCpuPct.toFixed(1) + "%") +
      " oomDelta=" +
      (server.oomKillsDelta == null ? "-" : server.oomKillsDelta),
  );
}

// ---------------------------------------------------------------- gates

function verdict(id, pass, detail, extra = {}) {
  return { id, status: pass === null ? "skip" : pass ? "pass" : "fail", pass, detail, ...extra };
}

function relativeGate(id, label, actual, baselineValue, factor = 2, note = "") {
  if (actual == null || baselineValue == null) return verdict(id, null, label + ": actual=" + fmtMs(actual) + " baseline=" + fmtMs(baselineValue) + " (missing samples)", { note });
  const target = baselineValue * factor;
  return verdict(id, actual <= target, label + ": " + fmtMs(actual) + " vs target " + fmtMs(target) + " (" + factor + "x baseline " + fmtMs(baselineValue) + ")" + (note ? " " + note : ""), { value: actual, target, baseline: baselineValue, note });
}

export function computeVerdicts({ opts, baselineSummary, mixed, sweep, overloadMain, overloadLimits, connection, sanity, servers, skipped }) {
  const verdicts = [];
  const p95Target = num(opts, "p95-target");
  const baseCat = baselineSummary ? baselineSummary.byCategory : {};
  const baseView = baseCat.view || null;
  const baseNav = baseCat.nav || null;
  const baseSearch = baseCat["search.content"] || baseCat.search || null;
  const basePkgPrep = baseCat["package.prepare"] || null;
  const basePkgDown = baseCat["package.download"] || null;
  const baseArchiveFirst = baseCat["archive.first"] || null;
  for (const item of sanity || []) verdicts.push(verdict("dataset." + item.name, item.ok, item.detail));
  for (const serverName of ["main", "limits", "conn"]) {
    const server = servers[serverName];
    if (!server) continue;
    verdicts.push(verdict("memory." + serverName + ".oom", server.oomKillsDelta == null ? null : server.oomKillsDelta === 0, "oom_kills delta=" + (server.oomKillsDelta == null ? "n/a" : server.oomKillsDelta) + " peakAnon=" + fmtMb(server.peakAnonBytes) + " memPeak=" + fmtMb(server.peakMemoryBytes)));
  }
  const limitMb = opts["server-memory-mb"] ? Number(opts["server-memory-mb"]) : null;
  if (servers.main && limitMb) {
    // cgroup memory.peak includes reclaimable page cache; judge process memory
    // (anon/RSS) against the container limit and report the cgroup peak too.
    const peak = servers.main.peakAnonBytes != null ? servers.main.peakAnonBytes : servers.main.peakRssBytes;
    verdicts.push(
      verdict(
        "memory.main.within-limit",
        peak == null ? null : peak <= limitMb * 1024 * 1024,
        "process memory peak=" + fmtMb(peak) + " limit=" + limitMb + "MB (cgroup memory.peak=" + fmtMb(servers.main.peakMemoryBytes) + ", page cache included)",
      ),
    );
  }
  if (mixed) {
    const view = mixed.byCategory.view;
    const nav = mixed.byCategory.nav;
    const archiveFirst = mixed.byCategory["archive.first"];
    const search = mixed.byCategory.search;
    verdicts.push(verdict("mixed.view.zero-failures", view ? view.errors === 0 : null, "normal viewing errors=" + (view ? view.errors : "n/a") + "/" + (view ? view.count : "n/a") + " 503=" + (view ? view.status503 : "n/a")));
    if (view) {
      verdicts.push(verdict("mixed.view.p95", view.p95 != null && view.p95 <= p95Target, "normal viewing p95=" + fmtMs(view.p95) + " target <=" + p95Target + "ms (p50=" + fmtMs(view.p50) + " p99=" + fmtMs(view.p99) + ")"));
      verdicts.push(verdict("mixed.view.p99", view.p99 != null && view.p99 <= 1000, "normal viewing p99=" + fmtMs(view.p99) + " reference <=1s"));
    }
    if (nav && baseNav) verdicts.push(relativeGate("mixed.nav.p95-relative", "nav p95", nav.p95, baseNav.p95, 2));
    if (archiveFirst) {
      if (baseArchiveFirst) verdicts.push(relativeGate("mixed.archive.first.p95-relative", "archive first-extract p95", archiveFirst.p95, baseArchiveFirst.p95, 2, "(baseline n=" + baseArchiveFirst.count + ")"));
      verdicts.push(verdict("mixed.archive.zero-503", archiveFirst.status503 === 0, "archive first-extract 503=" + archiveFirst.status503 + " errors=" + archiveFirst.errors));
    }
    if (search && baseSearch) {
      if (search.firstHitP95 != null && baseSearch.firstHitP95 != null) verdicts.push(relativeGate("mixed.search.first-hit-relative", "search first hit p95", search.firstHitP95, baseSearch.firstHitP95, 2));
      verdicts.push(relativeGate("mixed.search.total-relative", "search total p95", search.p95, baseSearch.p95, 2));
    }
    if (basePkgPrep) verdicts.push(relativeGate("mixed.package.prepare-relative", "package prepare p95", mixed.byCategory["package.prepare"] ? mixed.byCategory["package.prepare"].p95 : null, basePkgPrep.p95, 2));
    if (mixed.byCategory["package.download"]) {
      const pd = mixed.byCategory["package.download"];
      verdicts.push(verdict("mixed.package.download-ttfb", pd.ttfbP95 != null && pd.ttfbP95 <= 500, "package download first byte p95=" + fmtMs(pd.ttfbP95) + " target <=500ms"));
      if (basePkgDown && basePkgDown.mbps != null && pd.mbps != null) {
        const target = basePkgDown.mbps * 0.8;
        verdicts.push(verdict("mixed.package.throughput", pd.mbps >= target, "package download throughput=" + pd.mbps.toFixed(1) + "MB/s target >=" + target.toFixed(1) + "MB/s (80% baseline " + basePkgDown.mbps.toFixed(1) + "MB/s)"));
      }
    }
  }
  const duringOrWhole = (bg) => (bg && bg.viewDuring && bg.viewDuring.count >= 20 ? { stats: bg.viewDuring, scope: "during-burst" } : { stats: bg ? bg.view : null, scope: "whole-window" });
  if (sweep) {
    for (const category of ["extraction", "search", "package"]) {
      for (const point of sweep[category]) {
        const picked = duringOrWhole(point.background);
        const bgView = picked.stats;
        const prefix = "sweep." + category + "." + point.n;
        if (bgView && bgView.count > 0) {
          verdicts.push(verdict(prefix + ".background-errors", bgView.errorRate <= 0.01, "background view (" + picked.scope + ") errorRate=" + fmtPct(bgView.errorRate) + " (" + bgView.errors + "/" + bgView.count + ") 503=" + bgView.status503));
          if (baseView) verdicts.push(relativeGate(prefix + ".background-p95-relative", "background view (" + picked.scope + ") p95", bgView.p95, baseView.p95, 2));
        } else {
          verdicts.push(verdict(prefix + ".background-errors", null, "no background samples"));
        }
        if (point.server) verdicts.push(verdict(prefix + ".oom", point.server.oomKillsDelta == null ? null : point.server.oomKillsDelta === 0, "oom_kills delta=" + (point.server.oomKillsDelta == null ? "n/a" : point.server.oomKillsDelta)));
      }
    }
    const same = sweep.sameArchive;
    if (same) {
      verdicts.push(verdict("sweep.same-archive.all-200", same.tasks.errors === 0 && same.tasks.count === same.concurrentRequests, "concurrent opens=" + same.concurrentRequests + " ok=" + same.tasks.ok + " errors=" + same.tasks.errors + " statuses=" + JSON.stringify(same.tasks.statuses)));
      verdicts.push(verdict("sweep.same-archive.cached-after", same.cachedAfter.errors === 0, "cached follow-up after concurrent open ok=" + same.cachedAfter.ok + " p50=" + fmtMs(same.cachedAfter.p50)));
    }
  }
  if (overloadMain && baseView) {
    const picked = duringOrWhole(overloadMain.background);
    const bg = picked.stats;
    verdicts.push(verdict("overload.main.background-errors", bg.errorRate <= 0.01, "background view (" + picked.scope + ") errorRate=" + fmtPct(bg.errorRate) + " (" + bg.errors + "/" + bg.count + ") 503=" + bg.status503));
    verdicts.push(relativeGate("overload.main.background-p95-relative", "background view (" + picked.scope + ") p95", bg.p95, baseView.p95, 2));
    if (overloadMain.server) verdicts.push(verdict("overload.main.oom", overloadMain.server.oomKillsDelta == null ? null : overloadMain.server.oomKillsDelta === 0, "oom_kills delta=" + (overloadMain.server.oomKillsDelta == null ? "n/a" : overloadMain.server.oomKillsDelta)));
  }
  if (overloadLimits && baseView) {
    const picked = duringOrWhole(overloadLimits.background);
    const bg = picked.stats;
    verdicts.push(verdict("overload.limits.background-errors", bg.errorRate <= 0.01, "background view (" + picked.scope + ") errorRate=" + fmtPct(bg.errorRate) + " (" + bg.errors + "/" + bg.count + ") 503=" + bg.status503));
    verdicts.push(relativeGate("overload.limits.background-p95-relative", "background view (" + picked.scope + ") p95", bg.p95, baseView.p95, 2));
    verdicts.push(verdict("overload.limits.returns-503", overloadLimits.all503 > 0, "burst 503 responses=" + overloadLimits.all503 + " (low task limits: extract=2 search=2 package=1 queue=2 wait=2s)"));
    verdicts.push(verdict("overload.limits.retry-after-2", overloadLimits.all503 > 0 && overloadLimits.all503WithRetryAfter2 === overloadLimits.all503, "503 with Retry-After: 2 = " + overloadLimits.all503WithRetryAfter2 + "/" + overloadLimits.all503));
    if (overloadLimits.server) verdicts.push(verdict("overload.limits.oom", overloadLimits.server.oomKillsDelta == null ? null : overloadLimits.server.oomKillsDelta === 0, "oom_kills delta=" + (overloadLimits.server.oomKillsDelta == null ? "n/a" : overloadLimits.server.oomKillsDelta)));
  }
  if (connection) {
    for (const check of connection.checks) verdicts.push(verdict("connection." + check.name, check.pass, check.detail));
  }
  for (const note of skipped || []) verdicts.push(verdict(note.id, null, note.detail));
  return verdicts;
}

