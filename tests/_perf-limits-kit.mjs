// Shared HTTP client, stats, sampler, agents and workload helpers for
// tests/perf-limits.mjs. Node 22 built-ins only; no production code imports it.

import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DATASET } from "./_perf-limits-data.mjs";

const execFileAsync = promisify(execFile);
export const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

// ---------------------------------------------------------------- HTTP client

export function httpRequest(url, options = {}) {
  const { agent = undefined, headers = {}, timeoutMs = 120000, collect = false, onData = null } = options;
  return new Promise((resolveRequest) => {
    const started = performance.now();
    let settled = false;
    let ttfbMs = null;
    let bytes = 0;
    let req = null;
    let timer = null;
    const chunks = [];
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolveRequest({
        status: null,
        error: null,
        ttfbMs,
        bytes,
        durationMs: performance.now() - started,
        body: null,
        retryAfter: null,
        ...result,
      });
    };
    timer = setTimeout(() => {
      try {
        if (req) req.destroy(new Error("request timeout"));
      } catch {}
    }, timeoutMs);
    try {
      req = http.request(url, { method: "GET", headers, agent }, (res) => {
        ttfbMs = performance.now() - started;
        const retryAfter = res.headers["retry-after"] === undefined ? null : String(res.headers["retry-after"]);
        res.on("data", (chunk) => {
          bytes += chunk.length;
          if (collect) chunks.push(chunk);
          if (onData) {
            try {
              onData(chunk, performance.now() - started);
            } catch {}
          }
        });
        res.on("end", () => finish({ status: res.statusCode, retryAfter, body: collect ? Buffer.concat(chunks) : null }));
        res.on("error", (error) => finish({ error: String((error && error.message) || error), retryAfter }));
      });
      req.on("error", (error) => finish({ error: String((error && error.message) || error) }));
      req.end();
    } catch (error) {
      finish({ error: String((error && error.message) || error) });
    }
  });
}

export function recordFrom(kind, res, extra = {}) {
  return {
    kind,
    durationMs: res.durationMs,
    ttfbMs: res.ttfbMs,
    bytes: res.bytes,
    status: res.status,
    error: res.error,
    retryAfter: res.retryAfter,
    ...extra,
  };
}

export async function searchRequest(url, agent, timeoutMs) {
  const decoder = new TextDecoder();
  let buffer = "";
  let firstHitMs = null;
  let hits = 0;
  let doneEvent = null;
  let malformed = 0;
  const handleLine = (line, elapsedMs) => {
    if (!line.trim()) return;
    try {
      const event = JSON.parse(line);
      if (event.type === "hit") {
        hits += 1;
        if (firstHitMs === null) firstHitMs = elapsedMs;
      } else if (event.type === "done") {
        doneEvent = event;
      }
    } catch {
      malformed += 1;
    }
  };
  const res = await httpRequest(url, {
    agent,
    timeoutMs,
    onData: (chunk, elapsedMs) => {
      buffer += decoder.decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        handleLine(line, elapsedMs);
      }
    },
  });
  buffer += decoder.decode();
  if (buffer.trim()) handleLine(buffer.trim(), res.durationMs);
  const error = res.error || (res.status === 200 && (malformed > 0 || !doneEvent) ? "incomplete search stream" : null);
  return recordFrom("search", { ...res, error }, { firstHitMs, hits, done: doneEvent, malformed });
}

// ---------------------------------------------------------------------- stats

export function percentile(sorted, ratio) {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return sorted[index];
}

function countStatuses(records) {
  const statuses = {};
  for (const record of records) {
    const key = record.error ? "error" : String(record.status);
    statuses[key] = (statuses[key] || 0) + 1;
  }
  return statuses;
}

export function summarize(records) {
  const ok = records.filter((r) => !r.error && typeof r.status === "number" && r.status >= 200 && r.status < 400);
  const errors = records.length - ok.length;
  const status503 = records.filter((r) => r.status === 503).length;
  const retryAfter503 = records.filter((r) => r.status === 503 && r.retryAfter === "2").length;
  const durations = ok.map((r) => r.durationMs).filter((v) => typeof v === "number" && v >= 0).sort((a, b) => a - b);
  const ttfb = ok.map((r) => r.ttfbMs).filter((v) => typeof v === "number" && v >= 0).sort((a, b) => a - b);
  const firstHits = ok.map((r) => r.firstHitMs).filter((v) => typeof v === "number" && v >= 0).sort((a, b) => a - b);
  const totalBytes = ok.reduce((sum, r) => sum + (r.bytes || 0), 0);
  const totalSeconds = durations.reduce((sum, v) => sum + v, 0) / 1000;
  return {
    count: records.length,
    ok: ok.length,
    errors,
    errorRate: records.length ? errors / records.length : 0,
    status503,
    retryAfter503,
    statuses: countStatuses(records),
    p50: percentile(durations, 0.5),
    p95: percentile(durations, 0.95),
    p99: percentile(durations, 0.99),
    mean: durations.length ? durations.reduce((sum, v) => sum + v, 0) / durations.length : null,
    max: durations.length ? durations[durations.length - 1] : null,
    ttfbP50: percentile(ttfb, 0.5),
    ttfbP95: percentile(ttfb, 0.95),
    firstHitP50: percentile(firstHits, 0.5),
    firstHitP95: percentile(firstHits, 0.95),
    bytesTotal: totalBytes,
    mbps: totalSeconds > 0 ? totalBytes / (1024 * 1024) / totalSeconds : null,
    hitAvg: ok.length ? ok.reduce((sum, r) => sum + (r.hits || 0), 0) / ok.length : null,
  };
}

export function categoryOf(kind) {
  if (kind.startsWith("page.") || kind === "asset" || kind.startsWith("pageApi.")) return "view";
  if (kind.startsWith("nav.")) return "nav";
  if (kind === "search") return "search";
  if (kind.startsWith("search.")) return kind;
  if (kind.startsWith("package.")) return kind;
  if (kind.startsWith("archive.")) return kind;
  if (kind.startsWith("download.")) return "download";
  return kind;
}

export function summarizeBy(records, keyFn) {
  const groups = new Map();
  for (const record of records) {
    const key = keyFn(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const result = {};
  for (const key of [...groups.keys()].sort()) result[key] = summarize(groups.get(key));
  return result;
}

export const summarizeByKind = (records) => summarizeBy(records, (record) => record.kind);
export const summarizeByCategory = (records) => summarizeBy(records, (record) => categoryOf(record.kind));
export const recordsOfCategory = (records, category) => records.filter((record) => categoryOf(record.kind) === category);

// -------------------------------------------------------------- server sampler

const CGROUP_SCRIPT = [
  "cat /sys/fs/cgroup/memory.current 2>/dev/null || echo 0",
  "cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0",
  "awk '/^anon /{print $2}' /sys/fs/cgroup/memory.stat 2>/dev/null || echo 0",
  "awk '/^usage_usec /{print $2}' /sys/fs/cgroup/cpu.stat 2>/dev/null || echo 0",
  "awk '/^oom_kill /{print $2}' /sys/fs/cgroup/memory.events 2>/dev/null || echo 0",
].join("; ");

function parseCpuTime(text) {
  if (!text) return null;
  const parts = String(text).trim().split(":");
  if (parts.some((part) => part === "" || Number.isNaN(Number(part)))) return null;
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + Number(part);
  return seconds;
}

async function pidSample(pid) {
  if (!pid) return null;
  const { stdout } = await execFileAsync("ps", ["-o", "rss=,time=", "-p", String(pid)], { timeout: 3000 });
  const lines = stdout.trim().split("\n").filter(Boolean);
  const parts = (lines[lines.length - 1] || "").trim().split(/\s+/);
  if (parts.length < 2) return null;
  const rss = Number(parts[0]);
  if (!Number.isFinite(rss) || rss <= 0) return null;
  return { rssBytes: rss * 1024, anonBytes: null, peakMemoryBytes: rss * 1024, cpuSeconds: parseCpuTime(parts[1]), oomKills: null };
}

async function containerSample(container) {
  const { stdout } = await execFileAsync("docker", ["exec", container, "sh", "-c", CGROUP_SCRIPT], { timeout: 4000 });
  const lines = stdout.trim().split("\n").map((line) => Number(line.trim()));
  if (lines.length < 5 || lines.some((value) => !Number.isFinite(value))) return null;
  const [current, peak, anon, usageUsec, oomKill] = lines;
  return { rssBytes: current, anonBytes: anon, peakMemoryBytes: peak > 0 ? peak : current, cpuSeconds: usageUsec / 1000000, oomKills: oomKill };
}

function aggregateSnapshots(snapshots) {
  if (!snapshots.length) {
    return { samples: 0, peakRssBytes: null, peakAnonBytes: null, peakMemoryBytes: null, avgCpuPct: null, peakCpuPct: null, cpuSeconds: null, oomKillsDelta: null };
  }
  let peakRss = 0;
  let peakAnon = 0;
  let peakMemory = 0;
  for (const snap of snapshots) {
    if (snap.rssBytes != null) peakRss = Math.max(peakRss, snap.rssBytes);
    if (snap.anonBytes != null) peakAnon = Math.max(peakAnon, snap.anonBytes);
    if (snap.peakMemoryBytes != null) peakMemory = Math.max(peakMemory, snap.peakMemoryBytes);
  }
  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  const oomKillsDelta = first.oomKills != null && last.oomKills != null ? last.oomKills - first.oomKills : null;
  let cpuSeconds = null;
  let avgCpuPct = null;
  let peakCpuPct = null;
  if (first.cpuSeconds != null && last.cpuSeconds != null && last.t > first.t) {
    const wallSeconds = (last.t - first.t) / 1000;
    cpuSeconds = Math.max(0, last.cpuSeconds - first.cpuSeconds);
    avgCpuPct = (cpuSeconds / wallSeconds) * 100;
    let peak = 0;
    for (let i = 1; i < snapshots.length; i++) {
      const deltaWall = (snapshots[i].t - snapshots[i - 1].t) / 1000;
      const a = snapshots[i - 1].cpuSeconds;
      const b = snapshots[i].cpuSeconds;
      if (deltaWall > 0 && a != null && b != null) peak = Math.max(peak, ((b - a) / deltaWall) * 100);
    }
    peakCpuPct = snapshots.length > 1 ? peak : avgCpuPct;
  }
  return { samples: snapshots.length, peakRssBytes: peakRss || null, peakAnonBytes: peakAnon || null, peakMemoryBytes: peakMemory || null, avgCpuPct, peakCpuPct, cpuSeconds, oomKillsDelta };
}

export class Sampler {
  constructor({ pid = null, container = null, intervalMs = 500 }) {
    this.pid = pid;
    this.container = container;
    this.intervalMs = intervalMs;
    this.snapshots = [];
    this.timer = null;
    this.busy = false;
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    if (this.timer.unref) this.timer.unref();
    void this.tick();
  }
  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.busy) await sleep(150);
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const sample = this.container ? await containerSample(this.container) : await pidSample(this.pid);
      if (sample) this.snapshots.push({ t: Date.now(), ...sample });
    } catch {
      // cgroup may be unavailable or the container may have stopped; keep samples so far.
    } finally {
      this.busy = false;
    }
  }
  mark() {
    return { t: Date.now(), index: this.snapshots.length };
  }
  range(mark) {
    return aggregateSnapshots(this.snapshots.filter((snap) => snap.t >= mark.t));
  }
  summary() {
    return aggregateSnapshots(this.snapshots);
  }
}

// ------------------------------------------------------------ agents & prefix

export function createAgentPool(clients, socketsPerClient) {
  const agents = [];
  for (let i = 0; i < clients; i++) {
    agents.push(new http.Agent({ keepAlive: true, maxSockets: socketsPerClient, keepAliveMsecs: 1000 }));
  }
  return {
    agents,
    pick(index) {
      return agents[index % agents.length];
    },
    totalSockets() {
      let total = 0;
      for (const agent of agents) total += Object.keys(agent.sockets || {}).length + Object.keys(agent.freeSockets || {}).length;
      return total;
    },
    close() {
      for (const agent of agents) agent.destroy();
    },
  };
}

function parseRootPage(html) {
  const rootName = /data-root-name="([^"]*)"/.exec(html);
  if (!rootName) return null;
  const navApi = /data-nav-api="([^"]*)"/.exec(html);
  return { rootName: rootName[1], navApi: navApi ? navApi[1] : "/_nav" };
}

export async function detectContext(base, rootName) {
  const rootRes = await httpRequest(base + "/", { collect: true, timeoutMs: 15000 });
  if (rootRes.status === 200 && rootRes.body) {
    const parsed = parseRootPage(rootRes.body.toString("utf8"));
    if (parsed) return { base, prefix: "/", navApi: parsed.navApi || "/_nav", multi: false, rootName: parsed.rootName };
  }
  const name = rootName || "perf";
  const scoped = await httpRequest(base + "/" + encodeURIComponent(name) + "/", { collect: true, timeoutMs: 15000 });
  if (scoped.status === 200 && scoped.body) {
    const parsed = parseRootPage(scoped.body.toString("utf8"));
    const navApi = parsed && parsed.navApi ? parsed.navApi : "/" + encodeURIComponent(name) + "/_nav";
    return { base, prefix: "/" + encodeURIComponent(name) + "/", navApi, multi: true, rootName: name };
  }
  throw new Error("cannot detect root URL space at " + base + " (status " + rootRes.status + "/" + scoped.status + ")");
}

export function makeUrls(ctx) {
  const base = ctx.base;
  const prefix = base + ctx.prefix;
  return {
    page: (rel) => prefix + rel,
    search: (query, scope) => prefix + "_search?__mirador=search&q=" + encodeURIComponent(query) + "&scope=" + encodeURIComponent(scope),
    navRoot: (active) => base + ctx.navApi + "?__mirador=nav" + (active ? "&active=" + encodeURIComponent(active) : ""),
    navDir: (dir) => base + ctx.navApi + "?__mirador=nav&dir=" + encodeURIComponent(dir),
    dirZipPrepare: (dir) => prefix + dir + "?download=zip&prepare=1",
    dirZipDownload: (dir, token) => prefix + dir + "?download=zip&token=" + encodeURIComponent(token),
    offlinePrepare: (doc) => prefix + doc + "?__mirador=offline&prepare=1",
    offlineDownload: (doc, token) => prefix + doc + "?__mirador=offline&token=" + encodeURIComponent(token),
    archive: (rel, suffix) => prefix + rel + "/" + (suffix || ""),
    download: (rel) => prefix + rel + "?download=1",
  };
}

// ------------------------------------------------------------ workload core

export function makeRng(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}

export function pickWeighted(rng, items, weights) {
  let total = 0;
  for (const weight of weights) total += weight;
  let roll = rng() * total;
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return items[i];
  }
  return items[items.length - 1];
}

function assetWeight(name) {
  if (name === "app.js") return 0.28;
  if (name === "app.css") return 0.28;
  if (name === "markdown.css") return 0.12;
  if (name.startsWith("roboto")) return 0.06;
  if (name.startsWith("material-symbols")) return 0.06;
  if (name === "highlight.js") return 0.05;
  if (name === "hlworker.js") return 0.03;
  if (name === "highlight.css") return 0.02;
  return 0.02;
}

export async function discoverAssets(base, prefix) {
  const urls = new Set();
  for (const rel of ["", "docs/d00/doc-000.md", "src/s00/mod-000.rs"]) {
    const res = await httpRequest(base + prefix + rel, { collect: true, timeoutMs: 15000 });
    if (res.status !== 200 || !res.body) continue;
    const matches = res.body.toString("utf8").match(/\/_assets\/[A-Za-z0-9._-]+(?:\?[^"'\s<>]*)?/g) || [];
    for (const match of matches) urls.add(match.replace(/&amp;/g, "&"));
  }
  return [...urls];
}

export function createWorkload(ctx, opts, manifest) {
  const urls = makeUrls(ctx);
  const assets = [];
  let archiveSeq = 0;
  let packageSeq = 0;
  let downloadSeq = 0;
  const pageChoices = [
    { kind: "page.doc", weight: 0.76 },
    { kind: "page.source", weight: 0.09 },
    { kind: "page.dir", weight: 0.07 },
    { kind: "page.root", weight: 0.08 },
  ];
  const archiveTracker = {
    recentFirst: [],
    cachedCandidates: [],
    firstDispatched: 0,
    cachedDispatched: 0,
    fallbackFirst: 0,
    nextFirst(rng) {
      const excluded = new Set(this.recentFirst.slice(-DATASET.recentFirstExclude));
      let candidates = manifest.archives.pool.filter((archive) => !excluded.has(archive.rel));
      if (!candidates.length) candidates = manifest.archives.pool;
      const pick = candidates[Math.floor(rng() * candidates.length)];
      this.recentFirst.push(pick.rel);
      this.firstDispatched += 1;
      return { archive: pick, kind: "archive.first", suffix: "" };
    },
    noteCompletedFirst(archive) {
      this.cachedCandidates.push(archive);
      if (this.cachedCandidates.length > 8) this.cachedCandidates.shift();
    },
    nextCached(rng) {
      if (!this.cachedCandidates.length) {
        this.fallbackFirst += 1;
        const task = this.nextFirst(rng);
        this.firstDispatched -= 1;
        this.cachedDispatched += 1;
        return { ...task, kind: "archive.cached", fallback: true };
      }
      const recent = this.cachedCandidates.slice(-DATASET.cachedRecentCandidates);
      const pick = recent[Math.floor(rng() * recent.length)];
      this.cachedDispatched += 1;
      const roll = rng();
      if (roll < 0.5) return { archive: pick, kind: "archive.cached", suffix: "" };
      if (roll < 0.8) return { archive: pick, kind: "archive.cached", suffix: "docs/" };
      return { archive: pick, kind: "archive.cached", suffix: "docs/doc-000.md" };
    },
  };
  const docPath = (d, i) => "docs/d" + String(d).padStart(2, "0") + "/doc-" + String(i).padStart(3, "0") + ".md";
  const srcPath = (s, i) => "src/s" + String(s).padStart(2, "0") + "/mod-" + String(i).padStart(3, "0") + ".rs";
  async function runPage(agent, kind, rel) {
    return recordFrom(kind, await httpRequest(urls.page(rel), { agent }));
  }
  async function randomDoc(agent) {
    return runPage(agent, "page.doc", docPath(Math.floor(Math.random() * DATASET.docs.dirs), Math.floor(Math.random() * DATASET.docs.perDir)));
  }
  async function runAsset(agent) {
    const pick = assets[Math.floor(Math.random() * assets.length)];
    return recordFrom("asset", await httpRequest(ctx.base + pick, { agent }));
  }
  async function runNavRoot(agent) {
    const active = docPath(Math.floor(Math.random() * DATASET.docs.dirs), Math.floor(Math.random() * DATASET.docs.perDir));
    return recordFrom("nav.root", await httpRequest(urls.navRoot(active), { agent }));
  }
  async function runNavDir(agent, dir) {
    return recordFrom("nav.dir", await httpRequest(urls.navDir(dir), { agent }));
  }
  async function runNav(agent) {
    if (Math.random() < 0.55) return runNavRoot(agent);
    const dirs = ["big-dir", "docs", "corpus", "src", "text", "offline"];
    return runNavDir(agent, dirs[Math.floor(Math.random() * dirs.length)]);
  }
  async function runPageApiDoc(agent) {
    const rel = docPath(Math.floor(Math.random() * DATASET.docs.dirs), Math.floor(Math.random() * DATASET.docs.perDir));
    return recordFrom("pageApi.doc", await httpRequest(urls.page(rel), { agent, headers: { "x-mirador-page": "1" } }));
  }
  async function runPageApiDir(agent) {
    return recordFrom("pageApi.dir", await httpRequest(urls.page(manifest.pages.bigDir), { agent, headers: { "x-mirador-page": "1" } }));
  }
  async function runArchiveFirst(agent, archive) {
    return recordFrom("archive.first", await httpRequest(urls.archive(archive.rel), { agent }));
  }
  async function runArchiveCached(agent, archive, suffix, kind) {
    return recordFrom(kind || "archive.cached", await httpRequest(urls.archive(archive.rel, suffix), { agent }));
  }
  async function runSearchTask(agent, timeoutMs, options = {}) {
    const scope = options.scope || "content";
    const query = options.query || manifest.search.contentQuery;
    return searchRequest(urls.search(query, scope), agent, timeoutMs);
  }
  async function runPackageTask(agent, kind, timeoutMs) {
    const folder = kind === "folder";
    const prepareUrl = folder ? urls.dirZipPrepare(manifest.package.folderDir) : urls.offlinePrepare(manifest.package.offlineDoc);
    const prepare = await httpRequest(prepareUrl, { agent, collect: true, timeoutMs });
    const prepareRecord = recordFrom("package.prepare", prepare, { package: kind });
    if (prepare.error || prepare.status !== 200) return { prepare: prepareRecord, download: null };
    let token = null;
    try {
      token = JSON.parse(prepare.body.toString("utf8")).token;
    } catch {}
    if (!token) return { prepare: { ...prepareRecord, error: "missing download token" }, download: null };
    const downloadUrl = folder ? urls.dirZipDownload(manifest.package.folderDir, token) : urls.offlineDownload(manifest.package.offlineDoc, token);
    const download = await httpRequest(downloadUrl, { agent, timeoutMs });
    return { prepare: prepareRecord, download: recordFrom("package.download", download, { package: kind }) };
  }
  async function runDownload(agent, rel) {
    const kind = rel === manifest.download.archive ? "download.archive" : "download.file";
    return recordFrom(kind, await httpRequest(urls.download(rel), { agent }));
  }
  async function runDownloadTask(agent) {
    downloadSeq += 1;
    const rel = downloadSeq % 5 === 0 ? manifest.download.archive : manifest.download.file;
    return runDownload(agent, rel);
  }
  async function runMixedClass(cls, agent, rng, timeoutMs) {
    if (cls === "page") {
      const choice = pickWeighted(rng, pageChoices, pageChoices.map((item) => item.weight));
      if (choice.kind === "page.doc") return [await randomDoc(agent)];
      if (choice.kind === "page.source") {
        return [await runPage(agent, "page.source", srcPath(Math.floor(Math.random() * DATASET.src.dirs), Math.floor(Math.random() * DATASET.src.perDir)))];
      }
      if (choice.kind === "page.dir") return [await runPage(agent, "page.dir", manifest.pages.bigDir)];
      return [await runPage(agent, "page.root", "")];
    }
    if (cls === "asset") return [await runAsset(agent)];
    if (cls === "nav") return [await runNav(agent)];
    if (cls === "pageApi") return [Math.random() < 0.75 ? await runPageApiDoc(agent) : await runPageApiDir(agent)];
    if (cls === "archive") {
      archiveSeq += 1;
      const first = archiveSeq % 3 === 1;
      const task = first ? archiveTracker.nextFirst(rng) : archiveTracker.nextCached(rng);
      const record = await runArchiveCached(agent, task.archive, task.suffix, task.kind);
      if (!record.error && record.status === 200 && (task.kind === "archive.first" || task.fallback)) archiveTracker.noteCompletedFirst(task.archive);
      return [record];
    }
    if (cls === "search") return [await runSearchTask(agent, timeoutMs)];
    if (cls === "package") {
      packageSeq += 1;
      const kind = packageSeq % 2 === 0 ? "offline" : "folder";
      const result = await runPackageTask(agent, kind, timeoutMs);
      return result.download ? [result.prepare, result.download] : [result.prepare];
    }
    if (cls === "download") return [await runDownloadTask(agent)];
    throw new Error("unknown class " + cls);
  }
  return {
    urls,
    assets,
    archiveTracker,
    setup: async (base) => {
      const found = await discoverAssets(base, ctx.prefix);
      assets.push(...found);
      if (!assets.length) throw new Error("no /_assets references discovered on root/doc/src pages");
    },
    runMixedClass,
    runPage,
    runAsset,
    runNavRoot,
    runNavDir,
    runNav,
    runPageApiDoc,
    runPageApiDir,
    runArchiveFirst,
    runArchiveCached,
    runSearchTask,
    runPackageTask,
    runDownload,
    runDownloadTask,
    randomDoc,
  };
}

export const MIXED_WEIGHTS = [
  { cls: "page", weight: 0.32 },
  { cls: "asset", weight: 0.32 },
  { cls: "nav", weight: 0.09 },
  { cls: "pageApi", weight: 0.05 },
  { cls: "archive", weight: 0.12 },
  { cls: "search", weight: 0.07 },
  { cls: "package", weight: 0.02 },
  { cls: "download", weight: 0.01 },
];

export const VIEW_CLASSES = [
  { cls: "page", weight: 0.41 },
  { cls: "asset", weight: 0.41 },
  { cls: "nav", weight: 0.115 },
  { cls: "pageApi", weight: 0.065 },
];

function pickClass(rng, weights) {
  return pickWeighted(rng, weights.map((item) => item.cls), weights.map((item) => item.weight));
}

export async function runOpenLoop({ workload, agentPool, heavyAgentPool = null, tps, durationMs, weights, seed, timeoutMs, maxInFlight = 400 }) {
  const records = [];
  const active = new Set();
  const rng = makeRng(seed);
  let peakInFlight = 0;
  let peakSockets = 0;
  let dropped = 0;
  let inFlight = 0;
  const interval = 1000 / tps;
  const total = Math.max(1, Math.round((durationMs / 1000) * tps));
  const started = performance.now();
  const dispatch = (index) => {
    if (inFlight >= maxInFlight) {
      dropped += 1;
      return;
    }
    const cls = pickClass(rng, weights);
    const isView = cls === "page" || cls === "asset" || cls === "nav" || cls === "pageApi";
    const pool = isView || !heavyAgentPool ? agentPool : heavyAgentPool;
    const totalSockets = () => agentPool.totalSockets() + (heavyAgentPool ? heavyAgentPool.totalSockets() : 0);
    inFlight += 1;
    peakInFlight = Math.max(peakInFlight, inFlight);
    peakSockets = Math.max(peakSockets, totalSockets());
    const promise = (async () => {
      try {
        const produced = await workload.runMixedClass(cls, pool.pick(index), rng, timeoutMs);
        const atMs = performance.now() - started;
        for (const record of produced) {
          record.atMs = atMs;
          records.push(record);
        }
      } catch (error) {
        records.push({ kind: cls, durationMs: 0, ttfbMs: null, bytes: 0, status: null, error: String((error && error.message) || error), retryAfter: null, atMs: performance.now() - started });
      } finally {
        inFlight -= 1;
        peakSockets = Math.max(peakSockets, totalSockets());
      }
    })();
    active.add(promise);
    promise.finally(() => active.delete(promise));
  };
  for (let i = 0; i < total; i++) {
    const target = started + i * interval;
    const wait = target - performance.now();
    if (wait > 0) await sleep(wait);
    dispatch(i);
  }
  const scheduledMs = performance.now() - started;
  await Promise.allSettled([...active]);
  const elapsedMs = performance.now() - started;
  return {
    records,
    logicalRequests: total,
    dropped,
    peakInFlight,
    peakSockets,
    scheduledMs,
    elapsedMs,
    drainMs: elapsedMs - scheduledMs,
    scheduledTps: total / (scheduledMs / 1000),
    achievedTps: total / (elapsedMs / 1000),
  };
}

export async function runViewBackground({ workload, agentPool, tps, durationMs, seed, timeoutMs }) {
  return runOpenLoop({ workload, agentPool, tps, durationMs, weights: VIEW_CLASSES, seed, timeoutMs });
}
