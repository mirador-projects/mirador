// Shared HTTP, CLI/PTY and headless Chrome harness for feature integration tests.
//
// A feature integration module lives at
//   tests/integration/<category>/<subcategory>.mjs
// and declares scenarios with IDs that match docs/features and
// tests/fixtures/<category>/<subcategory>/<ID>/root. The runner copies that
// fixture to a temp directory and passes it to each scenario as ctx.fixtureRoot.
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

export const REPO = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const FIXTURES = join(REPO, 'tests', 'fixtures');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createChecker(suite) {
  let pass = 0;
  let fail = 0;
  const check = (name, ok, detail = '') => {
    if (ok) {
      pass += 1;
      console.log(`  \x1b[32mok\x1b[0m   ${name}`);
    } else {
      fail += 1;
      console.log(`  \x1b[31mFAIL\x1b[0m ${name}${detail ? ` (${detail})` : ''}`);
    }
    return Boolean(ok);
  };
  check.eq = (name, actual, expected) =>
    check(name, JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  check.includes = (name, haystack, needle) =>
    check(name, String(haystack).includes(needle), `missing ${JSON.stringify(needle)}`);
  check.excludes = (name, haystack, needle) =>
    check(name, !String(haystack).includes(needle), `unexpected ${JSON.stringify(needle)}`);
  check.finish = () => {
    console.log(`\n[${suite}] PASS=${pass} FAIL=${fail}`);
    return { pass, fail };
  };
  return check;
}

export function findBinary() {
  if (process.env.MIRADOR_BIN) return process.env.MIRADOR_BIN;
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const profile of ['release', 'debug']) {
    const candidate = join(REPO, 'target', profile, `mirador${exe}`);
    if (existsSync(candidate)) return candidate;
  }
  const built = spawnSync('cargo', ['build', '--release', '--quiet'], { cwd: REPO, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('cargo build --release failed');
  return join(REPO, 'target', 'release', `mirador${exe}`);
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find((path) => existsSync(path)) || null;
}

export async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

export async function waitHttp(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch { /* still starting */ }
    await sleep(100);
  }
  return false;
}

function parseRuntimeValue(raw) {
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
  }
  if (raw === 'true' || raw === 'false') return raw === 'true';
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

/** Parse top-level runtime scalars plus the `[[roots]]` array of tables. */
function parseRuntimeToml(text) {
  const record = {};
  const roots = [];
  let currentRoot = null;
  let inNestedTable = false;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^\[\[roots\]\]$/.test(line)) {
      currentRoot = {};
      roots.push(currentRoot);
      inNestedTable = false;
      continue;
    }
    if (line.startsWith('[')) {
      currentRoot = null;
      inNestedTable = true;
      continue;
    }
    const match = /^([a-z_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    if (currentRoot) {
      currentRoot[match[1]] = parseRuntimeValue(match[2].trim());
    } else if (!inNestedTable) {
      record[match[1]] = parseRuntimeValue(match[2].trim());
    }
  }
  if (roots.length > 0) {
    record.roots = roots;
    record.root = roots.length === 1 ? roots[0].path : null;
  }
  return record;
}

export async function readRuntimeRecords(configDir) {
  const dir = join(configDir, 'run');
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const records = [];
  for (const name of names) {
    if (!name.endsWith('.toml')) continue;
    try {
      const text = await readFile(join(dir, name), 'utf8');
      const record = parseRuntimeToml(text);
      if (record.code) records.push(record);
    } catch { /* raced with cleanup */ }
  }
  return records;
}

function latestRuntimeRecordSync(server) {
  const dir = join(server.configDir, 'run');
  let names = [];
  try { names = readdirSync(dir).filter((name) => name.endsWith('.toml') && !name.endsWith('.link.toml')); } catch { names = []; }
  const records = [];
  for (const name of names) {
    try {
      const record = parseRuntimeToml(readFileSync(join(dir, name), 'utf8'));
      if (record.code) records.push(record);
    } catch { /* ignore stale */ }
  }
  const byPort = records.find((record) => record.main_port === server.port);
  if (byPort) return byPort;
  const byConfig = server.instanceDir
    ? records.find((record) => record.config_dir === server.instanceDir)
    : null;
  if (byConfig) return byConfig;
  const configuredRoots = server.roots || [server.root];
  const byRoot = records.filter((record) => {
    if (Array.isArray(record.roots) && record.roots.length > 0) {
      return record.roots.some((entry) => configuredRoots.includes(entry.path));
    }
    return configuredRoots.includes(record.root);
  });
  byRoot.sort((left, right) => (right.started_unix || 0) - (left.started_unix || 0));
  return byRoot[0] || null;
}

export function refreshServerRecord(server) {
  const record = latestRuntimeRecordSync(server);
  if (!record) return null;
  server.runtimeCode = record.code;
  server.instanceDir = record.config_dir || null;
  server.instanceConfigId = record.config_id || null;
  server.settingsPath = record.settings_path || null;
  server.linkPath = join(record.config_dir, 'settings-link.toml');
  return record;
}

export async function startServer({ root, roots, extraArgs = [], env = {}, setupConfig, configDir: providedConfigDir, omitRoot = false, noSettings = false, port: requestedPort, unitName: requestedUnitName, cwd } = {}) {
  if (!root && !roots) throw new Error('startServer requires root');
  // `roots` starts a multi-root (or named single-root) profile:
  //   roots: ['./docs', { name: '文档', path: './docs' }, ...]
  // Existing tests pass only `root` and keep the single `--root <path>` form.
  const rootSpecs = roots || [root];
  const rootPaths = rootSpecs.map((entry) => (typeof entry === 'string' ? entry : entry.path));
  const firstRoot = root ?? rootPaths[0];
  const binary = findBinary();
  let lastError = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const port = requestedPort ?? await freePort();
    const unitName = requestedUnitName || `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const flags = ['run', unitName, '--host', '127.0.0.1', '--port', String(port)];
    if (!omitRoot) {
      for (const entry of rootSpecs) {
        if (typeof entry === 'string') flags.push('--root', entry);
        else flags.push('--root', `${entry.name}:${entry.path}`);
      }
    }
    flags.push(...extraArgs);
    const configDir = providedConfigDir || await mkdtemp(join(tmpdir(), 'mirador-config-'));
    if (setupConfig) await setupConfig(configDir);
    const child = spawn(binary, flags, {
      stdio: ['ignore', 'ignore', 'pipe'],
      cwd,
      env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
    });
    let log = '';
    child.stderr.on('data', (chunk) => { log += chunk.toString(); });
    let exited = false;
    child.once('exit', () => { exited = true; });
    let url = `http://127.0.0.1:${port}`;
    let runtimeRecord = null;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (exited) break;
      try {
        const records = await readRuntimeRecords(configDir);
        runtimeRecord = records.find((record) => record.pid === child.pid) || null;
        if (!runtimeRecord) {
          await sleep(50);
          continue;
        }
        if (runtimeRecord.main_port) url = `http://127.0.0.1:${runtimeRecord.main_port}`;
        const response = await fetch(`${url}/`);
        if (response.status < 500) break;
      } catch { /* still starting */ }
      await sleep(50);
    }
    if (runtimeRecord) {
      let settingsChildStarted = false;
      if (!noSettings) {
        const linkRun = spawnSync(binary, ['settings-link', unitName], {
          env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
          encoding: 'utf8',
          timeout: 10000,
        });
        if (linkRun.status !== 0) {
          lastError = `${linkRun.stderr || ''}${linkRun.stdout || ''}`;
          try { child.kill(); } catch { /* already stopped */ }
          await new Promise((resolve) => {
            if (exited) resolve();
            else {
              child.once('exit', resolve);
              setTimeout(resolve, 500);
            }
          });
          if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
          continue;
        }
        const match = /设置页链接：(\S+)/.exec(linkRun.stdout);
        if (!match) {
          lastError = `settings-link output missing link: ${linkRun.stdout}`;
          try { child.kill(); } catch { /* already stopped */ }
          await new Promise((resolve) => {
            child.once('exit', resolve);
            setTimeout(resolve, 500);
          });
          if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
          continue;
        }
        runtimeRecord.settings_origin = new URL(match[1]).origin;
        settingsChildStarted = true;
      }
      const stop = async () => {
        const stopPath = join(configDir, 'run', `${runtimeRecord.code}.settings.stop`);
        try { await writeFile(stopPath, ''); } catch { /* ignore */ }
        // `settings-link --global` starts its own settings process. Stop it too
        // instead of leaving it alive until the 10-minute link TTL expires.
        try {
          await writeFile(join(configDir, 'run', 'global-settings.settings.stop'), '');
        } catch { /* ignore */ }
        if (!exited) {
          try { child.kill(); } catch { /* already stopped */ }
          await new Promise((resolve) => {
            if (exited) { resolve(); return; }
            child.once('exit', resolve);
            setTimeout(resolve, 1500);
          });
        }
        if (settingsChildStarted) await sleep(800);
        if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
      };
      const server = {
        url,
        port: runtimeRecord.main_port || port,
        root: firstRoot,
        roots: rootPaths,
        binary,
        configDir,
        instanceDir: runtimeRecord.config_dir || null,
        instanceConfigId: runtimeRecord.config_id || null,
        runtimeCode: runtimeRecord.code,
        unitName,
        settingsPath: runtimeRecord.settings_path || null,
        linkPath: join(runtimeRecord.config_dir, 'settings-link.toml'),
        settingsUrl: runtimeRecord.settings_origin,
        env,
        stop,
        log: () => log,
      };
      return server;
    }
    lastError = log || 'server did not write runtime record';
    try { child.kill(); } catch { /* already exited */ }
    await new Promise((resolve) => {
      if (exited) resolve();
      else {
        child.once('exit', resolve);
        setTimeout(resolve, 500);
      }
    });
    if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
  }
  throw new Error(`server failed to start (${binary}):\n${lastError}`);
}

/**
 * Copy a fixture directory (the directory containing `root/`) to a temp dir.
 * The original fixture stays read-only; tests may mutate the temp copy.
 */
export async function copyFixture(fixtureDir, label = 'fixture', mutate) {
  const dir = await mkdtemp(join(tmpdir(), `mirador-fx-${label}-`));
  await cp(join(fixtureDir, 'root'), join(dir, 'root'), { recursive: true });
  const root = join(dir, 'root');
  if (mutate) await mutate(root, dir);
  return { root, dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function withTempRoot(fixtureDir, mutate) {
  return copyFixture(fixtureDir, 'feature', mutate);
}

/** Start a server and always stop it, even when the assertion block throws. */
export async function withServer(options, fn) {
  const server = await startServer(options);
  try {
    return await fn(server);
  } finally {
    await server.stop();
  }
}

/** Open a CDP page with a fixed viewport and always close it. */
export async function withPage(browser, fn, { width = 1440, height = 900 } = {}) {
  const page = await browser.openPage();
  try {
    await page.setViewport(width, height);
    return await fn(page);
  } finally {
    await page.close();
  }
}

export function expectAvailable() {
  return spawnSync('expect', ['-v'], { encoding: 'utf8' }).status === 0;
}

/** Run an expect program with extra environment variables. */
export function runExpect(script, env = {}, timeoutMs = 30000) {
  return spawnSync('expect', ['-c', script], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
}

function quoteTcl(value) {
  return `{${String(value).replaceAll('\\', '\\\\').replaceAll('}', '\\}')}}`;
}

/**
 * Run a command under a real pseudo-terminal and return its stdout text with
 * the terminal CR/ANSI noise stripped. Useful for `instances` table layout and
 * other TTY-only output. Expect provides the PTY on macOS and Linux.
 */
export function runPty(binary, args = [], { env = {}, cols = 80, rows = 40, timeoutMs = 30000 } = {}) {
  const envPrefix = `env COLUMNS=${cols} LINES=${rows}`;
  const argv = [envPrefix, quoteTcl(binary), ...args.map(quoteTcl)].join(' ');
  const script = [
    'log_user 0',
    `set timeout ${Math.max(1, Math.ceil(timeoutMs / 1000))}`,
    `spawn ${argv}`,
    'set output ""',
    'expect {',
    '  -re {(.|\\n)+} { append output $expect_out(0,string); exp_continue }',
    '  eof {}',
    '  timeout { exit 124 }',
    '}',
    'puts -nonewline $output',
  ].join('\n');
  const result = spawnSync('expect', ['-c', script], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  const text = String(result.stdout || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  return { ...result, text };
}

/** Generate a throwaway self-signed certificate for HTTPS integration tests. */
export function createSelfSignedCert(dir) {
  const cert = join(dir, 'cert.pem');
  const key = join(dir, 'key.pem');
  const generated = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', cert, '-days', '2',
      '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { encoding: 'utf8', timeout: 20000 },
  );
  if (generated.status !== 0) {
    throw new Error(`openssl cert generation failed: ${generated.stderr || generated.stdout}`);
  }
  return { cert, key };
}

export async function fetchText(url, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (!headers.has('accept')) headers.set('accept', 'text/html');
  if (!headers.has('sec-fetch-mode')) headers.set('sec-fetch-mode', 'navigate');
  if (!headers.has('sec-fetch-dest')) headers.set('sec-fetch-dest', 'document');
  let res;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      res = await fetch(url, { ...opts, headers });
      break;
    } catch (error) {
      lastError = error;
      await sleep(60);
    }
  }
  if (!res) throw lastError;
  return { status: res.status, headers: res.headers, text: await res.text() };
}

export async function fetchStatus(url, opts) {
  const res = await fetch(url, opts);
  return res.status;
}

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  static async connect(wsUrl) {
    const cdp = new CDP(wsUrl);
    cdp.ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      cdp.ws.addEventListener('open', resolve, { once: true });
      cdp.ws.addEventListener('error', reject, { once: true });
    });
    cdp.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && cdp.pending.has(message.id)) {
        const { resolve, reject } = cdp.pending.get(message.id);
        cdp.pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
        else resolve(message.result);
        return;
      }
      const handler = cdp.listeners.get(message.method);
      if (handler) handler(message.params, message.sessionId);
    });
    return cdp;
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(method, handler) { this.listeners.set(method, handler); }
  close() { try { this.ws.close(); } catch { /* closed */ } }
}

class BrowserPage {
  constructor(cdp, sessionId) {
    this.cdp = cdp;
    this.sessionId = sessionId;
  }
  send(method, params = {}) { return this.cdp.send(method, params, this.sessionId); }
  async goto(url) {
    await this.send('Page.enable');
    await this.send('Page.navigate', { url });
    const ok = await this.waitFor('document.readyState === "complete"', 8000);
    if (!ok) throw new Error(`navigation timeout: ${url}`);
    await sleep(120);
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    }
    return result.result?.value;
  }
  async waitFor(expression, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(`Boolean(${expression})`)) return true;
      } catch { /* page may still be loading */ }
      await sleep(30);
    }
    return false;
  }
  async reload() {
    await this.send('Page.enable');
    await this.send('Page.reload', { ignoreCache: true });
    const ok = await this.waitFor('document.readyState === "complete"', 8000);
    if (!ok) throw new Error('reload timeout');
    await sleep(120);
  }
  async html() { return this.evaluate('document.documentElement.outerHTML'); }
  async screenshot(path) {
    await this.send('Page.enable');
    const result = await this.send('Page.captureScreenshot', { format: 'png' });
    if (path) await writeFile(path, Buffer.from(result.data, 'base64'));
    return result.data;
  }
  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 });
  }
  async close() {
    try { await this.send('Page.close'); } catch { /* ignore */ }
  }
}

export async function launchBrowser({ ignoreCertificateErrors = false } = {}) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome/Chromium not found; set CHROME=/path/to/chrome');
  const profile = await mkdtemp(join(tmpdir(), 'mirador-chrome-'));
  // Keep browser-triggered downloads out of the user's real Downloads folder.
  // The directory is removed when the browser closes (set
  // MIRADOR_KEEP_DOWNLOADS=1 to retain it for debugging).
  const downloadsDir = await mkdtemp(join(tmpdir(), 'mirador-chrome-downloads-'));
  const headless = process.env.CHROME_HEADLESS_FLAG || '--headless=new';
  const child = spawn(chrome, [
    headless, '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    ...(ignoreCertificateErrors ? ['--ignore-certificate-errors'] : []),
    // Linux 容器里的 headless Chrome 默认没有指针设备，会报告 (hover: none) /
    // (pointer: coarse)，使依赖 @media (hover: hover) 的真实桌面悬停样式无法测试。
    // 与 Playwright 一样声明一个可悬停的细指针；触摸测试仍可显式启 touch emulation。
    '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2',
    '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`Chrome did not expose DevTools:\n${buffer}`)), 30000);
    child.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited early (${code}):\n${buffer}`)); });
  });
  const cdp = await CDP.connect(wsUrl);
  let browserDownloadBehavior = false;
  try {
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadsDir,
      eventsEnabled: false,
    });
    browserDownloadBehavior = true;
  } catch {
    // Older Chromium builds only support the per-page command; apply it in
    // openPage below.
  }
  const openPage = async () => {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new BrowserPage(cdp, sessionId);
    if (!browserDownloadBehavior) {
      await page.send('Page.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadsDir,
      });
    }
    return page;
  };
  const close = async () => {
    cdp.close();
    try { child.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(resolve, 1500);
    });
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    if (process.env.MIRADOR_KEEP_DOWNLOADS === '1') {
      console.error(`[browser downloads retained] ${downloadsDir}`);
    } else {
      await rm(downloadsDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    }
  };
  return { openPage, close, downloadsDir };
}

/**
 * Add artificial network latency so a document navigation stays in flight long
 * enough for the delayed loading overlay to appear. Pass 0 to disable.
 */
export async function setNetworkLatency(page, latencyMs) {
  await page.send('Network.enable');
  await page.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: latencyMs,
    downloadThroughput: latencyMs > 0 ? 20 * 1024 * 1024 : -1,
    uploadThroughput: latencyMs > 0 ? 20 * 1024 * 1024 : -1,
  });
}

/**
 * Record loading-overlay lifecycle events on the page and persist them to
 * sessionStorage on pagehide. CDP Runtime.evaluate is deferred while a document
 * navigation is pending, so navigation tests with network latency read this log
 * after the destination page loads. Each show event captures the card text,
 * ARIA role/live attributes, scene presence/animation and geometry. The old
 * spinner fields stay for compatibility (they are false/empty after the
 * per-function scene migration).
 */
export async function installLoadingRecorder(page) {
  await page.evaluate(`(() => {
    const events = [];
    let shown = null;
    let settleTimer = 0;
    const snapshot = () => {
      const overlay = document.querySelector('.loading-overlay');
      if (!overlay) return null;
      const card = overlay.querySelector('.loading-card');
      const rect = card?.getBoundingClientRect();
      const overlayRect = overlay.getBoundingClientRect();
      const stageEl = card?.querySelector('.loading-stage');
      const sceneEl = stageEl?.querySelector('.scene');
      const sceneParts = sceneEl ? Array.from(sceneEl.querySelectorAll('*')) : [];
      return {
        t: Math.round(performance.now()),
        text: (card?.textContent || '').trim(),
        role: card?.getAttribute('role') || '',
        live: card?.getAttribute('aria-live') || '',
        stage: !!stageEl,
        scene: stageEl?.dataset.scene || '',
        detail: card?.querySelector('.loading-detail')?.textContent || '',
        tone: overlay.dataset.tone || '',
        spinner: !!card?.querySelector('.loading-spinner'),
        sceneAnimation: sceneEl ? getComputedStyle(sceneEl).animationName : '',
        sceneAnimations: sceneParts
          .map((part) => getComputedStyle(part).animationName)
          .filter((name) => name && name !== 'none'),
        sceneVisible: sceneParts.filter(
          (part) => Number.parseFloat(getComputedStyle(part).opacity) > 0.05,
        ).length,
        dock: overlay.dataset.dock || '',
        position: getComputedStyle(overlay).position,
        overlayAnimation: getComputedStyle(overlay).animationName,
        cardAnimation: card ? getComputedStyle(card).animationName : '',
        spinnerAnimation: card?.querySelector('.loading-spinner')
          ? getComputedStyle(card.querySelector('.loading-spinner')).animationName
          : '',
        overlayOpacity: getComputedStyle(overlay).opacity,
        full: Math.abs(overlayRect.width - innerWidth) <= 1 && Math.abs(overlayRect.height - innerHeight) <= 1,
        card: rect ? {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          left: Math.round(rect.left),
          top: Math.round(rect.top),
        } : null,
        viewport: { width: innerWidth, height: innerHeight },
      };
    };
    const record = () => {
      const state = snapshot();
      if (state && !shown) {
        shown = state;
        const event = { type: 'show', ...state };
        events.push(event);
        // The scrim/card entry animations start at opacity 0 and a 6px offset;
        // record a settled snapshot once they finish for geometry assertions.
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          settleTimer = 0;
          const settled = snapshot();
          if (settled) {
            event.settled = settled;
            persist();
          }
        }, 260);
      } else if (!state && shown) {
        shown = null;
        events.push({ type: 'hide', t: Math.round(performance.now()) });
        persist();
      }
    };
    const persist = () => {
      try { sessionStorage.setItem('__loadingEvents', JSON.stringify(events)); } catch { /* ignore */ }
    };
    const observer = new MutationObserver(record);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('pagehide', () => {
      record();
      events.push({
        type: 'pagehide',
        t: Math.round(performance.now()),
        overlay: document.querySelector('.loading-overlay') ? 'present' : 'absent',
      });
      persist();
    });
    window.addEventListener('pageshow', (event) => {
      events.push({
        type: 'pageshow',
        t: Math.round(performance.now()),
        persisted: Boolean(event.persisted),
        overlay: document.querySelector('.loading-overlay') ? 'present' : 'absent',
      });
      persist();
    });
    try {
      sessionStorage.removeItem('__loadingEvents');
      sessionStorage.removeItem('__loadingClickAt');
    } catch { /* ignore */ }
    persist();
  })()`);
}

/** Read the loading lifecycle log persisted by installLoadingRecorder(). */
export async function readLoadingEvents(page) {
  return page.evaluate(`(() => {
    try {
      return {
        events: JSON.parse(sessionStorage.getItem('__loadingEvents') || '[]'),
        clickAt: Number(sessionStorage.getItem('__loadingClickAt') || '0'),
      };
    } catch {
      return { events: [], clickAt: 0 };
    }
  })()`);
}

export function hasCommand(name) {
  return spawnSync('which', [name], { encoding: 'utf8' }).status === 0;
}


/** Clean settings URL for the settings origin that is currently link-issued. */
export function settingsCleanUrl(server) {
  return `${server.settingsUrl}/settings?__mirador=settings`;
}

export function newSettingsLink(server) {
  refreshServerRecord(server);
  const args = ['settings-link', server.unitName || server.runtimeCode];
  const result = spawnSync(server.binary, args, {
    env: { ...process.env, MIRADOR_CONFIG_DIR: server.configDir, ...(server.env || {}) },
    encoding: 'utf8',
    timeout: 10000,
  });
  if (result.status !== 0) {
    throw new Error(`mirador settings-link failed: ${result.stderr || result.stdout}`);
  }
  const match = /设置页链接：(\S+)/.exec(result.stdout);
  if (!match) throw new Error(`mirador settings-link output missing link: ${result.stdout}`);
  server.settingsUrl = new URL(match[1]).origin;
  return match[1];
}

export function newGlobalSettingsLink(server) {
  const result = spawnSync(server.binary, ['settings-link', '--global'], {
    env: {
      ...process.env,
      ...(server.env || {}),
      MIRADOR_CONFIG_DIR: server.configDir,
    },
    encoding: 'utf8',
    timeout: 10000,
  });
  if (result.status !== 0) {
    throw new Error(
      `mirador settings-link --global failed: ${result.stderr || result.stdout}`,
    );
  }
  const match = /设置页链接：(\S+)/.exec(result.stdout);
  if (!match) {
    throw new Error(
      `mirador settings-link --global output missing link: ${result.stdout}`,
    );
  }
  return match[1];
}

export async function openSettingsLink(link) {
  let response;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      response = await fetch(link, { redirect: 'manual' });
      break;
    } catch (error) {
      lastError = error;
      await sleep(60);
    }
  }
  if (!response) throw lastError;
  const setCookie = response.headers.get('set-cookie') || '';
  return {
    status: response.status,
    location: response.headers.get('location'),
    setCookie,
    cookie: setCookie.split(';')[0],
  };
}

export async function openSettingsSession(server) {
  const link = newSettingsLink(server);
  const opened = await openSettingsLink(link);
  return { link, ...opened };
}
