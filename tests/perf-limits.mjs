#!/usr/bin/env node
// Connection and heavy-task limits load test for mirador (plan section 5).
//
// Independent benchmark, not part of run-all.sh / CI. Real release binary (or
// remote containers started by tests/perf-limits-docker.sh) + real generated
// dataset (tests/_perf-limits-data.mjs): empty-load baseline, 20 TPS mixed
// viewing load, concurrency hard-limit sweeps (N = 1,2,4,8,16 distinct archive
// first extractions, searches, packages under 20 TPS view background),
// same-archive concurrency, overload bursts with 503 + Retry-After on a low
// task-limit instance, and connection protection (max connections, slow/partial
// headers, idle keep-alive) on a low connection-limit instance.
//
// The 16-archive pool cache is tuned via --archive-cache-bytes to about 3/4 of
// its extracted size (DATASET.cacheHoldFraction): the archive class dispatches
// 1/3 first extractions (archives outside the last 12 picks, evicted) and 2/3
// cached reads (following the last 3 extracted archives), matching plan 5.2;
// dispatched counts are recorded. The main server is started with that cache
// size in local mode; tests/perf-limits-docker.sh passes the same flag.
//
// Output: tables + optional JSON (--json <file>). Exit code is 0 even when
// qualification gates fail (a low configuration is data, not a script error);
// --strict exits 1 if any gate fails. Scenarios needing the limits/conn
// instance are SKIP (not fail) when --limits-url / --conn-url are absent.
//
// Local mode:
//   node tests/perf-limits.mjs --duration 60 --json /tmp/perf.json
//   MIRADOR_PERF_NO_BUILD=1 node tests/perf-limits.mjs --data-dir /tmp/mirador-perf-limits-data
//   node tests/perf-limits.mjs --prepare-data /data
// Remote mode (Docker):
//   bash tests/perf-limits-docker.sh run 1c2g
//   node tests/perf-limits.mjs --url http://127.0.0.1:18080 --limits-url http://127.0.0.1:18081 \
//     --conn-url http://127.0.0.1:18082 --manifest .logs/perf-limits/manifest.json \
//     --container mirador-perf-main --limits-container mirador-perf-limits \
//     --conn-container mirador-perf-conn --server-memory-mb 2048 --json out.json
// See docs/testing/README.md for the Docker profiles and result interpretation.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import net from "node:net";
import { generateDataset } from "./_perf-limits-data.mjs";
import { httpRequest, sleep, Sampler, createAgentPool, detectContext, createWorkload } from "./_perf-limits-kit.mjs";
import {
  runBaseline,
  runMixed,
  runSweep,
  runOverload,
  runConnection,
  printStatsTable,
  printServer,
  fmtMs,
  fmtMb,
  computeVerdicts,
} from "./_perf-limits-scenarios.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);

const DEFAULTS = {
  "root-name": "perf",
  tps: 20,
  duration: 60,
  sweep: "1,2,4,8,16",
  clients: 40,
  "sockets-per-client": 4,
  "conn-max": 16,
  "read-timeout": 2,
  "background-tps": 20,
  "sweep-window": 8,
  "overload-window": 12,
  "task-timeout": 120,
  "baseline-samples": 5,
  "p95-target": 300,
  scenarios: "baseline,mixed,sweep,overload,connection",
  "server-args": "",
  "limits-args": "",
  "conn-args": "",
  "server-memory-mb": "",
  "limits-memory-mb": "",
  "conn-memory-mb": "",
  json: "",
  container: "",
  "limits-container": "",
  "conn-container": "",
  bin: "",
  root: "",
  "data-dir": "",
  manifest: "",
  url: "",
  "limits-url": "",
  "conn-url": "",
  "prepare-data": "",
};
const BOOLEAN_FLAGS = new Set(["strict", "reset-data", "no-build", "help", "verbose"]);

const HELP = [
  "mirador connection/concurrency limits load test",
  "",
  "Data:",
  "  --prepare-data <dir>     Generate the real dataset under <dir>/root + manifest.json and exit (JSON on stdout)",
  "  --data-dir <dir>         Local mode dataset cache (default: system temp/mirador-perf-limits-data)",
  "  --root <dir>             Local mode existing dataset root (manifest at <dir>/../manifest.json or --manifest)",
  "  --manifest <file>        Dataset manifest (remote mode requires it)",
  "  --reset-data             Regenerate the local dataset even if present",
  "",
  "Target:",
  "  --url <base>             Remote main server (skips local server spawning)",
  "  --limits-url <base>      Remote low-task-limit server (overload/503 scenario; default limits 2/2/1 queue 2 wait 2s)",
  "  --conn-url <base>        Remote low-connection-limit server (connection scenario; default max 16 timeout 2s)",
  "  --bin <path>             Local mirador binary (default target/release/mirador; builds unless --no-build)",
  "  --root-name <name>       Root name for multi-root servers (default perf)",
  "  --server-args <str>      Extra CLI args for the local main server (local mode; main gets --archive-cache-bytes)",
  "  --limits-args <str>      Override local limits-server args",
  "  --conn-args <str>        Override local conn-server args",
  "  --container <name>       Sample main server RSS/CPU from this Docker container (remote mode)",
  "  --limits-container <name>  Same for the limits server",
  "  --conn-container <name>    Same for the connection server",
  "  --server-memory-mb <n>   Memory limit of the main container (memory gate)",
  "",
  "Load:",
  "  --tps <n>                Mixed load target requests/second (default 20)",
  "  --duration <sec>         Mixed load duration (default 60; acceptance 600)",
  "  --sweep <csv>            Concurrency sweep values (default 1,2,4,8,16)",
  "  --clients <n>            Virtual browser clients (default 40)",
  "  --sockets-per-client <n> Keep-alive sockets per client (default 4)",
  "  --background-tps <n>     View background during sweeps/overload (default 20)",
  "  --sweep-window <sec>     Background window per sweep point (default 8)",
  "  --overload-window <sec>  Background window for overload (default 12)",
  "  --task-timeout <sec>     Per-request timeout for burst tasks (default 120)",
  "  --baseline-samples <n>   Measured samples for simple baseline endpoints (default 5)",
  "  --conn-max <n>           Max connections configured on the conn server (default 16)",
  "  --read-timeout <sec>     Read timeout configured on the conn server (default 2)",
  "  --p95-target <ms>        Main p95 line for normal viewing requests (default 300)",
  "",
  "Output:",
  "  --scenarios <csv>        Subset of baseline,mixed,sweep,overload,connection",
  "  --json <path>            Write the full JSON result",
  "  --strict                 Exit 1 when any qualification gate fails",
  "  --verbose                Print server stderr lines",
  "  --help                   Show this help",
].join("\n");

function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw.startsWith("--")) throw new Error("unexpected argument: " + raw);
    let key = raw.slice(2);
    let value = null;
    const eq = key.indexOf("=");
    if (eq >= 0) {
      value = key.slice(eq + 1);
      key = key.slice(0, eq);
    }
    if (BOOLEAN_FLAGS.has(key)) {
      opts[key] = true;
      continue;
    }
    if (!(key in DEFAULTS)) throw new Error("unknown option --" + key);
    if (value === null) {
      value = argv[++i];
      if (value === undefined) throw new Error("missing value for --" + key);
    }
    opts[key] = value;
  }
  return opts;
}

function num(opts, key) {
  const value = Number(opts[key]);
  if (!Number.isFinite(value) || value < 0) throw new Error("--" + key + " must be a non-negative number");
  return value;
}

function splitArgs(text) {
  const args = [];
  let current = "";
  let quote = null;
  for (const ch of String(text || "")) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
  });
}

async function waitServer(base, label, child, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) throw new Error(label + " exited early with code " + child.exitCode);
    const res = await httpRequest(base + "/", { timeoutMs: 1500, agent: false });
    if (res.status === 200 || res.status === 308 || res.status === 301) return true;
    lastError = res.error || "status=" + res.status;
    await sleep(150);
  }
  throw new Error(label + " did not become ready at " + base + " (" + lastError + ")");
}

async function findBinary(opts) {
  const configured = opts.bin || process.env.MIRADOR_BIN || "";
  const release = join(REPO, "target/release/mirador");
  if (configured) {
    if (!existsSync(configured)) throw new Error("binary not found: " + configured);
    return resolve(configured);
  }
  const skipBuild = opts["no-build"] || process.env.MIRADOR_PERF_NO_BUILD === "1";
  if (skipBuild) {
    if (!existsSync(release)) throw new Error("release binary missing: " + release + " (omit --no-build or set --bin)");
    return release;
  }
  console.error("[build] cargo build --release --locked ...");
  const built = spawnSync("cargo", ["build", "--release", "--locked", "--quiet"], { cwd: REPO, stdio: "inherit" });
  if (built.status !== 0) throw new Error("cargo build --release --locked failed");
  if (!existsSync(release)) throw new Error("release binary missing after build: " + release);
  return release;
}

async function startLocalServer({ binary, label, rootDir, args, verbose }) {
  const port = await freePort();
  const configDir = await mkdtemp(join(tmpdir(), "mirador-perf-cfg-"));
  const base = "http://127.0.0.1:" + port;
  const child = spawn(binary, ["run", "perf-" + label, "--root", "perf:" + rootDir, "--host", "127.0.0.1", "--port", String(port), ...args], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir },
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    stderr = (stderr + text).slice(-12000);
    if (verbose) process.stderr.write("[" + label + "] " + text);
  });
  try {
    await waitServer(base, label, child, 30000);
  } catch (error) {
    try { child.kill("SIGKILL"); } catch {}
    throw new Error(String(error.message || error) + "\n" + stderr.slice(-2000));
  }
  return { base, child, configDir, label, args };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }
  const startedAt = new Date().toISOString();
  const scenarios = new Set(String(opts.scenarios).split(",").map((part) => part.trim()).filter(Boolean));
  const log = (text) => console.error("[perf-limits] " + text);
  if (opts["prepare-data"]) {
    const dir = resolve(opts["prepare-data"]);
    await mkdir(dir, { recursive: true });
    const manifest = await generateDataset(dir, { log: (text) => console.error("[data] " + text) });
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }
  const remote = Boolean(opts.url);
  let manifest = null;
  let rootDir = "";
  let dataDir = "";
  let binary = "";
  const serversToKill = [];
  const samplers = { main: null, limits: null, conn: null };
  const sources = { main: null, limits: null, conn: null };
  const skipped = [];
  let mainAgents = null;
  const installSignals = () => {
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.on(signal, () => {
        for (const server of serversToKill) {
          try { server.child.kill("SIGKILL"); } catch {}
        }
        process.exit(130);
      });
    }
  };
  try {
    if (remote) {
      if (!opts.manifest) throw new Error("remote mode (--url) needs --manifest <file> (or run tests/perf-limits-docker.sh)");
      manifest = JSON.parse(await readFile(resolve(opts.manifest), "utf8"));
      sources.main = { base: opts.url.replace(/\/+$/, ""), args: splitArgs(opts["server-args"]) };
      if (opts["limits-url"]) sources.limits = { base: opts["limits-url"].replace(/\/+$/, ""), args: splitArgs(opts["limits-args"]) };
      if (opts["conn-url"]) sources.conn = { base: opts["conn-url"].replace(/\/+$/, ""), args: splitArgs(opts["conn-args"]) };
    } else {
      let manifestPath = "";
      if (opts.root) {
        rootDir = resolve(opts.root);
        manifestPath = opts.manifest ? resolve(opts.manifest) : join(dirname(rootDir), "manifest.json");
        if (!existsSync(manifestPath)) throw new Error("manifest not found for --root: " + manifestPath + " (use --data-dir or --prepare-data first)");
      } else {
        dataDir = resolve(opts["data-dir"] || join(tmpdir(), "mirador-perf-limits-data"));
        rootDir = join(dataDir, "root");
        manifestPath = join(dataDir, "manifest.json");
        if (opts["reset-data"] || !existsSync(manifestPath) || !existsSync(rootDir)) {
          log("generating dataset in " + dataDir + " (real ZIP/PNG/text files; one-time, cached afterwards)");
          await mkdir(dataDir, { recursive: true });
          await generateDataset(dataDir, { log: (text) => log(text) });
        }
      }
      manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      binary = await findBinary(opts);
      const specs = [
        {
          kind: "main",
          args: ["--archive-cache-bytes", String(manifest.mixedArchiveCacheBytes), ...splitArgs(opts["server-args"])],
        },
        {
          kind: "limits",
          args:
            splitArgs(opts["limits-args"]).length > 0
              ? splitArgs(opts["limits-args"])
              : ["--archive-extract-concurrency", "2", "--search-concurrency", "2", "--package-concurrency", "1", "--task-queue-limit", "2", "--task-wait-timeout", "2"],
        },
        {
          kind: "conn",
          args:
            splitArgs(opts["conn-args"]).length > 0
              ? splitArgs(opts["conn-args"])
              : ["--max-connections", String(opts["conn-max"]), "--connection-read-timeout", String(opts["read-timeout"])],
        },
      ];
      for (const spec of specs) {
        const started = await startLocalServer({ binary, label: spec.kind, rootDir, args: spec.args, verbose: Boolean(opts.verbose) });
        sources[spec.kind] = { ...started, args: spec.args };
        serversToKill.push(started);
        log("started " + spec.kind + " server at " + started.base + " args=[" + spec.args.join(" ") + "]");
      }
      installSignals();
      samplers.main = new Sampler({ pid: sources.main.child.pid });
      samplers.limits = new Sampler({ pid: sources.limits.child.pid });
      samplers.conn = new Sampler({ pid: sources.conn.child.pid });
    }
    if (remote) {
      if (opts.container) samplers.main = new Sampler({ container: opts.container });
      if (opts["limits-container"] && sources.limits) samplers.limits = new Sampler({ container: opts["limits-container"] });
      if (opts["conn-container"] && sources.conn) samplers.conn = new Sampler({ container: opts["conn-container"] });
    }
    for (const key of ["main", "limits", "conn"]) {
      if (samplers[key]) samplers[key].start();
    }
    const ctxMain = await detectContext(sources.main.base, opts["root-name"]);
    log("main root: " + (ctxMain.multi ? "multi-root " + ctxMain.prefix : "single-root at /") + " navApi=" + ctxMain.navApi);
    const workload = createWorkload(ctxMain, opts, manifest);
    await workload.setup(sources.main.base);
    log("discovered " + workload.assets.length + " asset URLs");
    let ctxLimits = null;
    if (sources.limits) ctxLimits = await detectContext(sources.limits.base, opts["root-name"]);
    const limitsWorkload = ctxLimits ? createWorkload(ctxLimits, opts, manifest) : null;
    if (limitsWorkload) limitsWorkload.assets.push(...workload.assets);
    mainAgents = createAgentPool(num(opts, "clients"), num(opts, "sockets-per-client"));
    const result = {
      meta: {
        startedAt,
        finishedAt: null,
        node: process.version,
        platform: process.platform + "/" + process.arch,
        mode: remote ? "remote" : "local",
        binary: binary || null,
        mainUrl: sources.main.base,
        limitsUrl: sources.limits ? sources.limits.base : null,
        connUrl: sources.conn ? sources.conn.base : null,
        serverArgs: sources.main.args,
        limitsArgs: sources.limits ? sources.limits.args : [],
        connArgs: sources.conn ? sources.conn.args : [],
        durationSec: num(opts, "duration"),
        targetTps: num(opts, "tps"),
        sweep: String(opts.sweep),
        backgroundTps: num(opts, "background-tps"),
        sweepWindowSec: num(opts, "sweep-window"),
        overloadWindowSec: num(opts, "overload-window"),
        clients: num(opts, "clients"),
        socketsPerClient: num(opts, "sockets-per-client"),
        scenarios: [...scenarios],
      },
      dataset: {
        counts: manifest.counts,
        mixedArchiveCacheBytes: manifest.mixedArchiveCacheBytes,
        archives: {
          pool: manifest.archives.pool.length,
          sweep: manifest.archives.sweep.length,
          overloadMain: manifest.archives.overloadMain.length,
          overloadLimits: manifest.archives.overloadLimits.length,
          same: manifest.archives.same ? 1 : 0,
          nested: manifest.archives.nested ? 1 : 0,
        },
      },
      scenarios: {},
      verdicts: [],
    };
    let baselineResult = null;
    let mixedResult = null;
    let sweepResult = null;
    let overloadMainResult = null;
    let overloadLimitsResult = null;
    let connectionResult = null;
    const timeoutMs = num(opts, "task-timeout") * 1000;

    if (scenarios.has("baseline")) {
      log("scenario: empty-load baseline");
      const baselineAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });
      try {
        baselineResult = await runBaseline({ ctx: ctxMain, workload, opts: { ...opts, manifestData: manifest }, mainAgent: baselineAgent });
      } finally {
        baselineAgent.destroy();
      }
      const byKind = baselineResult.byKind;
      baselineResult.summary = { byKind, byCategory: baselineResult.byCategory };
      result.scenarios.baseline = { byKind, byCategory: baselineResult.byCategory, sanity: baselineResult.sanity };
      // Baseline already extracted the first three pool archives; keep mixed's first-extraction picks off them for a while.
      for (const fresh of manifest.archives.pool.slice(0, 3)) workload.archiveTracker.recentFirst.push(fresh.rel);
      printStatsTable("empty-load baseline (by kind)", byKind);
      printStatsTable("empty-load baseline (by category)", baselineResult.byCategory);
      for (const item of baselineResult.sanity) console.log("  sanity " + (item.ok ? "ok" : "FAIL") + " " + item.name + ": " + item.detail);
    }
    if (scenarios.has("mixed")) {
      log("scenario: mixed " + num(opts, "tps") + " TPS for " + num(opts, "duration") + "s");
      const heavyAgents = createAgentPool(Math.max(8, Math.min(16, num(opts, "clients"))), 8);
      try {
        mixedResult = await runMixed({ workload, opts, agentPool: mainAgents, heavyAgentPool: heavyAgents, mainSampler: samplers.main });
      } finally {
        heavyAgents.close();
      }
      result.scenarios.mixed = mixedResult;
      printStatsTable("mixed " + num(opts, "tps") + " TPS (" + num(opts, "duration") + "s) by category", mixedResult.byCategory);
      printStatsTable("mixed by kind", mixedResult.byKind);
      console.log(
        "  logical=" + mixedResult.logicalRequests + " http=" + mixedResult.httpRequests + " dropped=" + mixedResult.dropped + " achievedTps=" + mixedResult.achievedTps.toFixed(2) + " peakInFlight=" + mixedResult.peakInFlight + " peakSockets=" + mixedResult.peakSockets + " archiveFirst=" + mixedResult.archiveIntent.firstDispatched + " archiveCached=" + mixedResult.archiveIntent.cachedDispatched + " archiveFallbackFirst=" + mixedResult.archiveIntent.fallbackFirst,
      );
      printServer("main server during mixed", mixedResult.server);
      mainAgents.close();
      mainAgents = null;
    }
    if (scenarios.has("sweep")) {
      log("scenario: concurrency sweep " + opts.sweep + " under " + opts["background-tps"] + " TPS view background");
      sweepResult = await runSweep({ workload, opts: { ...opts, manifestData: manifest }, mainSampler: samplers.main });
      result.scenarios.sweep = sweepResult;
      for (const category of ["extraction", "search", "package"]) {
        console.log("\n-- sweep " + category + " (background " + sweepResult.backgroundTps + " TPS, window " + sweepResult.sweepWindowMs / 1000 + "s) --");
        for (const point of sweepResult[category]) {
          const v = point.background.viewDuring && point.background.viewDuring.count > 0 ? point.background.viewDuring : point.background.view;
          const taskText = Object.entries(point.tasks)
            .map(([kind, stats]) => kind + ": n=" + stats.count + " p50=" + fmtMs(stats.p50) + " p95=" + fmtMs(stats.p95) + " err=" + stats.errors + " 503=" + stats.status503)
            .join("; ");
          console.log("  N=" + String(point.n).padEnd(2) + " tasks=" + fmtMs(point.tasksDurationMs).padEnd(7) + " bgView n=" + v.count + " p95=" + fmtMs(v.p95) + " err=" + v.errors + " 503=" + v.status503 + " | " + taskText);
          if (point.server) console.log("       server cpuAvg=" + (point.server.avgCpuPct == null ? "-" : point.server.avgCpuPct.toFixed(0) + "%") + " memPeak=" + fmtMb(point.server.peakMemoryBytes));
        }
      }
      const same = sweepResult.sameArchive;
      console.log("\n-- same-archive concurrency --");
      console.log("  6 concurrent opens: n=" + same.tasks.count + " ok=" + same.tasks.ok + " errors=" + same.tasks.errors + " p50=" + fmtMs(same.tasks.p50) + " p95=" + fmtMs(same.tasks.p95) + " max=" + fmtMs(same.tasks.max) + "; cached after: p50=" + fmtMs(same.cachedAfter.p50) + " statuses=" + JSON.stringify(same.tasks.statuses));
    }
    if (scenarios.has("overload")) {
      log("scenario: overload bursts");
      const mainArchives = manifest.archives.overloadMain;
      overloadMainResult = await runOverload({
        workload,
        opts,
        sampler: samplers.main,
        label: "main",
        archives: mainArchives,
        extractCount: mainArchives.length,
        searchCount: 8,
        packageCount: 6,
        serverMemoryMb: opts["server-memory-mb"] ? Number(opts["server-memory-mb"]) : null,
      });
      result.scenarios.overloadMain = overloadMainResult;
      console.log("\n-- overload: main instance (" + mainArchives.length + " fresh archives + 8 searches + 6 packages under " + overloadMainResult.background.achievedTps.toFixed(1) + " TPS view background) --");
      printStatsTable("overload main tasks", overloadMainResult.tasks);
      printStatsTable("overload main background during burst (view/nav)", { view: overloadMainResult.background.viewDuring, nav: overloadMainResult.background.navDuring });
      printStatsTable("overload main background whole window (view/nav)", { view: overloadMainResult.background.view, nav: overloadMainResult.background.nav });
      console.log("  burstTasksMs=" + overloadMainResult.tasksDurationMs.toFixed(0) + " 503=" + overloadMainResult.all503 + " retryAfter2=" + overloadMainResult.all503WithRetryAfter2 + " peakInFlight=" + overloadMainResult.background.peakInFlight + " peakSockets=" + overloadMainResult.background.peakSockets);
      printServer("main server during overload", overloadMainResult.server);
      if (sources.limits) {
        const limitArchives = manifest.archives.overloadLimits;
        overloadLimitsResult = await runOverload({
          workload: limitsWorkload,
          opts,
          sampler: samplers.limits,
          label: "limits",
          archives: limitArchives,
          extractCount: limitArchives.length,
          searchCount: 10,
          packageCount: 6,
          serverMemoryMb: opts["limits-memory-mb"] ? Number(opts["limits-memory-mb"]) : null,
        });
        result.scenarios.overloadLimits = overloadLimitsResult;
        console.log("\n-- overload: low-task-limit instance (extract=2 search=2 package=1 queue=2 wait=2s; " + limitArchives.length + " archives + 10 searches + 6 packages under " + overloadLimitsResult.background.achievedTps.toFixed(1) + " TPS view background) --");
        printStatsTable("overload limits tasks", overloadLimitsResult.tasks);
        printStatsTable("overload limits background during burst (view/nav)", { view: overloadLimitsResult.background.viewDuring, nav: overloadLimitsResult.background.navDuring });
        printStatsTable("overload limits background whole window (view/nav)", { view: overloadLimitsResult.background.view, nav: overloadLimitsResult.background.nav });
        console.log("  burstTasksMs=" + overloadLimitsResult.tasksDurationMs.toFixed(0) + " 503=" + overloadLimitsResult.all503 + " retryAfter2=" + overloadLimitsResult.all503WithRetryAfter2);
        printServer("limits server during overload", overloadLimitsResult.server);
      } else {
        skipped.push({ id: "overload.limits", detail: "skipped: no --limits-url (low-task-limit instance) provided" });
      }
    }
    if (scenarios.has("connection")) {
      log("scenario: connection protection");
      if (sources.conn) {
        connectionResult = await runConnection({ connUrl: sources.conn.base, opts });
        result.scenarios.connection = connectionResult;
        console.log("\n-- connection protection (max=" + connectionResult.connMax + ", read timeout=" + connectionResult.readTimeoutSecs + "s) --");
        for (const check of connectionResult.checks) console.log("  " + (check.status === "pass" ? "ok   " : check.status === "fail" ? "FAIL " : "skip ") + check.name + ": " + check.detail);
      } else {
        skipped.push({ id: "connection", detail: "skipped: no --conn-url (low-connection-limit instance) provided" });
      }
    }
    for (const key of ["main", "limits", "conn"]) {
      if (samplers[key]) await samplers[key].stop();
    }
    const serverSummaries = {
      main: samplers.main ? samplers.main.summary() : null,
      limits: samplers.limits ? samplers.limits.summary() : null,
      conn: samplers.conn ? samplers.conn.summary() : null,
    };
    result.servers = serverSummaries;
    result.meta.finishedAt = new Date().toISOString();
    result.verdicts = computeVerdicts({
      opts,
      baselineSummary: baselineResult ? baselineResult.summary : null,
      mixed: mixedResult,
      sweep: sweepResult,
      overloadMain: overloadMainResult,
      overloadLimits: overloadLimitsResult,
      connection: connectionResult,
      sanity: baselineResult ? baselineResult.sanity : [],
      servers: serverSummaries,
      skipped,
    });
    console.log("\n== qualification gates ==");
    let failed = 0;
    let passed = 0;
    let skippedCount = 0;
    for (const item of result.verdicts) {
      if (item.status === "fail") failed += 1;
      else if (item.status === "pass") passed += 1;
      else skippedCount += 1;
      const tag = item.status === "pass" ? "PASS" : item.status === "fail" ? "FAIL" : item.status === "skip" ? "SKIP" : "UNKNOWN";
      console.log("  [" + tag + "] " + item.id + " — " + item.detail);
    }
    console.log("\n== server summary ==");
    printServer("main", serverSummaries.main);
    printServer("limits", serverSummaries.limits);
    printServer("conn", serverSummaries.conn);
    console.log(
      "\nperf-limits summary: gates pass=" + passed + " fail=" + failed + " skip=" + skippedCount +
        " | mixed " + num(opts, "tps") + " TPS" +
        (mixedResult ? " achieved=" + mixedResult.achievedTps.toFixed(2) + " viewP95=" + fmtMs(mixedResult.byCategory.view && mixedResult.byCategory.view.p95) + " viewErr=" + (mixedResult.byCategory.view ? mixedResult.byCategory.view.errors : "?") : "") +
        (dataDir ? " | dataset=" + dataDir : ""),
    );
    if (opts.json) {
      const target = resolve(opts.json);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, JSON.stringify(result, null, 2));
      console.log("json: " + target);
    }
    if (opts.strict && failed > 0) process.exitCode = 1;
  } finally {
    if (mainAgents) mainAgents.close();
    for (const server of serversToKill) {
      try { server.child.kill("SIGKILL"); } catch {}
    }
    for (const server of serversToKill) {
      try { await rm(server.configDir, { recursive: true, force: true }); } catch {}
    }
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(2);
});
