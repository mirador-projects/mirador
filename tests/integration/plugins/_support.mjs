// Shared helpers for the plugins integration scenarios (PLG-01..10).
// Prefixed with `_` so the feature runner and feature-map walker skip it.
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  REPO,
  fetchText,
  newSettingsLink,
  openSettingsLink,
  sleep,
} from '../../support/harness.mjs';
import { parseSettingsLinkJson } from '../../support/runtime-contract.mjs';

export async function makeDir(path) {
  await mkdir(path, { recursive: true });
  return path;
}

export async function writeExecutable(path, body) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body.endsWith('\n') ? body : `${body}\n`);
  await chmod(path, 0o755);
  return path;
}

export async function writeText(path, body) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
  return path;
}

export function manifestText({
  id,
  name,
  description,
  extensions = [],
  fileNames = [],
  command,
  args = [],
  timeoutMs,
  apiVersion = 1,
}) {
  const lines = [`api_version = ${apiVersion}`, `id = ${JSON.stringify(id)}`];
  if (name) lines.push(`name = ${JSON.stringify(name)}`);
  if (description) lines.push(`description = ${JSON.stringify(description)}`);
  if (extensions.length) lines.push(`extensions = [${extensions.map((e) => JSON.stringify(e)).join(', ')}]`);
  if (fileNames.length) lines.push(`file_names = [${fileNames.map((e) => JSON.stringify(e)).join(', ')}]`);
  lines.push(`command = ${JSON.stringify(command)}`);
  if (args.length) lines.push(`args = [${args.map((a) => JSON.stringify(a)).join(', ')}]`);
  if (timeoutMs != null) lines.push(`timeout_ms = ${timeoutMs}`);
  return `${lines.join('\n')}\n`;
}

export async function writeManifest(dir, fileName, options) {
  return writeText(join(dir, fileName), manifestText(options));
}

/** Write a run unit's `[plugins]` overrides (settings.toml). */
export async function writeUnitSettings(configDir, unitName, pairs, extra = '') {
  const dir = join(configDir, 'instances', unitName);
  const body = pairs.length
    ? `[plugins]\n${pairs.map(([id, value]) => `${id} = ${value}`).join('\n')}\n${extra}`
    : extra;
  return writeText(join(dir, 'settings.toml'), body);
}

export async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function waitForFile(path, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return true;
    await sleep(15);
  }
  return false;
}

export async function waitUntil(check, timeoutMs = 6000, interval = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await sleep(interval);
  }
  return false;
}

export function runCli(binary, args, { env = {}, timeout = 20000 } = {}) {
  return spawnSync(binary, args, {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout,
  });
}

/** Run `mirador settings-link` with an explicit env, returning link + opened session. */
export async function issueSettingsLink(server, env = {}) {
  const result = runCli(server.binary, ['settings-link', server.unitName, '--json'], {
    env: { MIRADOR_CONFIG_DIR: server.configDir, ...env },
  });
  if (result.status !== 0) {
    throw new Error(`settings-link failed: ${result.stderr || result.stdout}`);
  }
  const link = parseSettingsLinkJson(result.stdout, { command: 'mirador settings-link --json' }).link;
  const opened = await openSettingsLink(link);
  return { link, ...opened };
}

/** Fetch the clean settings page HTML with a fresh one-time link session. */
export async function fetchSettingsHtml(server, env = {}) {
  const link = newSettingsLink(server);
  const opened = await openSettingsLink(link);
  const cleanUrl = `${new URL(link).origin}/settings?__mirador=settings`;
  const page = await fetchText(cleanUrl, { headers: { cookie: opened.cookie } });
  return { cookie: opened.cookie, cleanUrl, html: page.text, status: page.status, link };
}

export function parseFormField(html, name) {
  const match = new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html);
  return match ? match[1].replaceAll('&amp;', '&') : '';
}

/** POST a JSON body to the internal /_format endpoint. */
export async function postFormat(server, body, { rawBody } = {}) {
  const response = await fetch(`${server.url}/_format?__mirador=format`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: rawBody ?? JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    contentType: response.headers.get('content-type') || '',
    text,
    json: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null,
  };
}

/** Parse the source container's data-format-* attributes from page HTML. */
export function sourceFormatAttrs(html) {
  const match = /<div class="source-wrap[^"]*"([^>]*)>/.exec(html);
  if (!match) return null;
  const attrs = match[1];
  const pick = (name) => {
    const found = new RegExp(`${name}="([^"]*)"`).exec(attrs);
    return found ? found[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&#x27;', "'") : null;
  };
  let candidates = [];
  const rawCandidates = pick('data-format-candidates');
  if (rawCandidates) {
    try { candidates = JSON.parse(rawCandidates); } catch { candidates = []; }
  }
  return {
    provider: pick('data-format-provider'),
    engine: pick('data-format-engine'),
    worker: pick('data-format-worker'),
    language: pick('data-format-language'),
    family: pick('data-format-family'),
    filename: pick('data-format-filename'),
    candidates,
    raw: attrs,
  };
}

/** Record CDP network requests (page + session) for asset and format assertions. */
export async function recordNetwork(page) {
  await page.send('Network.enable');
  const requests = [];
  page.cdp.on('Network.requestWillBeSent', (params) => {
    requests.push({
      url: params?.request?.url || '',
      method: params?.request?.method || 'GET',
      postData: params?.request?.postData || '',
    });
  });
  return requests;
}

/** Install a fetch logger in the page; survives only until the next navigation. */
export async function installFetchLog(page) {
  await page.evaluate(`(() => {
    window.__fetchLog = [];
    const original = window.fetch.bind(window);
    window.fetch = (...args) => {
      const input = args[0];
      const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
      const options = args[1] || {};
      window.__fetchLog.push({ url: String(url), method: options.method || 'GET', body: typeof options.body === 'string' ? options.body : '' });
      return original(...args);
    };
  })()`);
}

export async function fetchLog(page) {
  return page.evaluate('window.__fetchLog || []');
}

/**
 * Fetch log entries for the format endpoint only. The navigation island
 * prefetches `/_nav` through the same `window.fetch`, so raw fetch counts are
 * not a stable measure of format requests.
 */
export async function formatFetchLog(page) {
  return (await fetchLog(page)).filter((entry) => String(entry.url).includes('/_format'));
}

/** Record loading overlay show/hide events without fixed sleeps. */
export async function installOverlayRecorder(page) {
  await page.evaluate(`(() => {
    window.__overlayEvents = [];
    const snapshot = () => {
      const overlay = document.querySelector('.loading-overlay');
      if (!overlay) return null;
      return {
        text: (overlay.textContent || '').trim(),
        message: overlay.querySelector('.loading-message')?.textContent || '',
        scene: overlay.querySelector('.scene')?.getAttribute('class') || '',
        sceneCount: overlay.querySelectorAll('.scene').length,
        tone: overlay.dataset.tone || '',
      };
    };
    let last = null;
    const record = () => {
      const next = snapshot();
      if (next && !last) window.__overlayEvents.push({ type: 'show', ...next });
      if (!next && last) window.__overlayEvents.push({ type: 'hide' });
      last = next;
    };
    new MutationObserver(record).observe(document.body, { childList: true, subtree: true });
    record();
  })()`);
}

export async function overlayEvents(page) {
  return page.evaluate('window.__overlayEvents || []');
}

export async function installWorkerLog(page) {
  await page.evaluate(`(() => {
    window.__workers = [];
    const OriginalWorker = window.Worker;
    window.Worker = function(url, options) {
      window.__workers.push({ url: String(url), type: (options && options.type) || '' });
      return new OriginalWorker(url, options);
    };
    window.Worker.prototype = OriginalWorker.prototype;
  })()`);
}

export async function workerLog(page) {
  return page.evaluate('window.__workers || []');
}

export async function clickFormat(page) {
  // `source` is a when:'visible' island: the server-rendered format toggle
  // exists before the island binds its click handler. Wait for the mount so a
  // slow CI runner cannot lose the click before the handler is attached.
  const mounted = await page.waitFor(
    "window.__miradorIslands?.mounted.includes('source')",
    5000,
  );
  if (!mounted) throw new Error('source island did not mount before format click');
  await page.evaluate("document.getElementById('format-toggle')?.click()");
}

export async function waitFormatted(page, timeoutMs = 9000) {
  return page.waitFor(
    "(document.querySelector('.source-format-view code')?.textContent || '').length > 0",
    timeoutMs,
  );
}

export async function formattedText(page) {
  return page.evaluate("document.querySelector('.source-format-view code')?.textContent || ''");
}

export function stripSpace(text) {
  return String(text).replace(/\s+/g, '');
}

/**
 * Bundle the pure formatting TypeScript helpers (content gate, shared
 * trailing-comma analysis, per-family equivalence rules, the family contract,
 * Prettier option candidates) so the browser scenario can assert the exact
 * function matrix that runs inside the page and workers. There is no
 * conservative layout fallback.
 */
export async function loadFormatPure(workDir) {
  const esbuild = await import(pathToFileURL(join(REPO, 'web/node_modules/esbuild/lib/main.js')).href);
  const result = await esbuild.build({
    stdin: {
      contents: [
        "export * from './content.ts';",
        "export * from './prettier-options.ts';",
        "export * from './trailing-comma.ts';",
        "export * from './equivalence.ts';",
        "export * from './families.ts';",
      ].join('\n'),
      resolveDir: join(REPO, 'web/src/format'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    write: false,
  });
  const file = join(workDir, `format-pure-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  await writeFile(file, result.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

export async function readTextFile(path) {
  return readFile(path, 'utf8');
}
