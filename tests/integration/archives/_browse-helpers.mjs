// Shared helpers for the archives/browse integration scenarios.
// Files starting with `_` are skipped by the feature runner and feature-map walker.
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSelfSignedCert,
  freePort,
  readRuntimeRecords,
  sleep,
} from '../../support/harness.mjs';

export const IS_WINDOWS = process.platform === 'win32';
export { sleep };

export const DOC_HEADERS = {
  accept: 'text/html',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

export function mergeHeaders(extra = {}) {
  const merged = { ...DOC_HEADERS };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === null) delete merged[key.toLowerCase()];
    else merged[key.toLowerCase()] = value;
  }
  return merged;
}

/** Fetch with navigation headers by default; returns status, headers, text and bytes. */
export async function docRequest(url, { method = 'GET', headers = {}, body, redirect = 'manual' } = {}) {
  const response = await fetch(url, {
    method,
    headers: mergeHeaders(headers),
    body,
    redirect,
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, buffer, text: buffer.toString('utf8') };
}

/** Fetch without navigation headers (subresources and raw entry bytes). */
export async function rawFetch(url, { method = 'GET', headers = {}, body, redirect = 'manual' } = {}) {
  const response = await fetch(url, { method, headers, body, redirect });
  const buffer = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, buffer, text: buffer.toString('utf8') };
}

/**
 * Raw HTTP request that sends the path verbatim; Node's URL parser normalizes
 * `..` and `%2e%2e` before fetch sends them.
 */
export function rawRequest(port, path, { method = 'GET', headers = {}, body = null, timeoutMs = 6000 } = {}) {
  const finalHeaders = {
    host: `127.0.0.1:${port}`,
    accept: 'text/html',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    ...headers,
  };
  if (body !== null && finalHeaders['content-length'] === undefined) {
    finalHeaders['content-length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method, headers: finalHeaders, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            buffer,
            text: buffer.toString('utf8'),
          });
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout ${method} ${path}`)));
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

/** JSON unlock POST (password only in the form body). */
export async function unlockArchive(base, target, password, { cookie, query = '', redirect = 'manual' } = {}) {
  const headers = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'application/json',
  };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${base}/_archive?__mirador=archive`, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ path: target, query, password }),
    redirect,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') || ''].filter(Boolean);
  const setCookie = setCookies.join('\n');
  return {
    status: res.status,
    headers: res.headers,
    json,
    text,
    setCookie,
    cookie: setCookie ? setCookie.split('\n')[0].split(';')[0] : cookie || '',
  };
}

/** Native HTML form POST (no JS): success is a 303, failure re-renders the prompt. */
export async function nativeUnlock(base, target, password, { cookie, query = '' } = {}) {
  const headers = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'text/html',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${base}/_archive?__mirador=archive`, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ path: target, query, password }),
    redirect: 'manual',
  });
  const text = await res.text();
  return {
    status: res.status,
    location: res.headers.get('location') || '',
    setCookie: res.headers.get('set-cookie') || '',
    text,
  };
}

/** Parse a ZIP (stored/deflated entries) via its central directory. */
export function zipEntries(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('ZIP EOCD not found');
  const count = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  let offset = centralOffset;
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error(`bad central header at ${offset}`);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`unsupported ZIP method ${method} for ${name}`);
    entries.push({ name, size: uncompressedSize, data, text: data.toString('utf8') });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function zipNames(buffer) {
  return zipEntries(buffer).map((entry) => entry.name);
}

export function zipText(buffer, name) {
  const entry = zipEntries(buffer).find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`ZIP entry ${name} not found`);
  return entry.text;
}

/**
 * Trigger a real Chrome download (anchor click or JS-initiated navigation) and
 * return the downloaded file. `Browser.setDownloadBehavior` is browser-wide.
 *
 * Always pass `expected`: Chrome's own background component downloads (for
 * example a CRX that lands as `downloads.html`) can appear in the same temp
 * directory while the test is waiting. Selecting the first completed file
 * would then read the wrong bytes, so wait for the expected filename instead.
 */
export async function browserDownload(browser, page, { url, click, expected, timeoutMs = 12000 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'mirador-download-'));
  await page.cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true });
  if (click) {
    await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(click)}); if (!el) throw new Error('missing click target'); el.click(); })()`);
  } else {
    await page.evaluate(
      `(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(url)}; a.style.display = 'none'; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 0); })()`,
    );
  }
  const deadline = Date.now() + timeoutMs;
  let files = [];
  let seen = [];
  while (Date.now() < deadline) {
    await sleep(120);
    const current = await readdir(dir);
    seen = current;
    files = current.filter((name) => !name.endsWith('.crdownload') && (!expected || name === expected));
    if (files.length > 0) {
      await sleep(200);
      const settled = (await readdir(dir)).filter((name) => !name.endsWith('.crdownload') && (!expected || name === expected));
      if (settled.length === files.length) { files = settled; break; }
      files = [];
    }
  }
  if (files.length === 0) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw new Error(
      `browser download did not produce a file (${click || url})${expected ? `; expected ${expected}; saw ${JSON.stringify(seen)}` : ''}`,
    );
  }
  const name = expected && files.includes(expected) ? expected : files[0];
  const buffer = await readFile(join(dir, name));
  return { name, buffer, dir, cleanup: () => rm(dir, { recursive: true, force: true }).catch(() => {}) };
}

/** Read every regular file under a config dir as text (for password leak scans). */
export async function readConfigText(configDir) {
  const out = [];
  const walk = async (dir) => {
    let entries = [];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        try { out.push({ path, text: await readFile(path, 'utf8') }); } catch { /* binary/locked */ }
      }
    }
  };
  await walk(configDir);
  return out;
}

/** TLS request helper for the Secure unlock-cookie assertion (self-signed cert). */
export function httpsRequest(url, { method = 'GET', headers = {}, body = null, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const finalHeaders = { ...headers };
    if (body !== null && finalHeaders['content-length'] === undefined && finalHeaders['Content-Length'] === undefined) {
      finalHeaders['content-length'] = Buffer.byteLength(body);
    }
    const req = https.request(
      {
        host: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: finalHeaders,
        rejectUnauthorized: false,
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode,
            headers: res.headers,
            setCookie: res.headers['set-cookie'] || [],
            text: raw,
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('TLS request timeout')));
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

/** Start the real binary with TLS for one Secure-cookie assertion. */
export async function startTlsServer({ binary, root, unitName = 'arc05-tls' }) {
  const certDir = await mkdtemp(join(tmpdir(), 'mirador-arc-tls-'));
  const configDir = await mkdtemp(join(tmpdir(), 'mirador-arc-tls-config-'));
  const { cert, key } = createSelfSignedCert(certDir);
  const port = await freePort();
  const args = ['run', unitName, '--host', '127.0.0.1', '--port', String(port), '--root', root, '--tls-cert', cert, '--tls-key', key];
  const child = spawn(binary, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir },
  });
  let log = '';
  child.stderr.on('data', (chunk) => { log += chunk.toString(); });
  let exited = false;
  child.once('exit', () => { exited = true; });
  const deadline = Date.now() + 12000;
  let record = null;
  while (Date.now() < deadline && !exited) {
    try {
      const records = await readRuntimeRecords(configDir);
      record = records.find((entry) => entry.pid === child.pid) || null;
      if (record) {
        const probe = await httpsRequest(`https://127.0.0.1:${record.main_port}/`).catch(() => null);
        if (probe && probe.status < 500) break;
      }
    } catch { /* still starting */ }
    await sleep(80);
  }
  if (!record || exited) {
    try { child.kill(); } catch { /* already gone */ }
    await rm(configDir, { recursive: true, force: true }).catch(() => {});
    await rm(certDir, { recursive: true, force: true }).catch(() => {});
    throw new Error(`TLS server did not start: ${log}`);
  }
  const stop = async () => {
    if (!exited) {
      try { child.kill(); } catch { /* already gone */ }
      await new Promise((resolve) => {
        if (exited) return resolve();
        child.once('exit', resolve);
        setTimeout(resolve, 1500);
      });
    }
    await sleep(200);
    await rm(configDir, { recursive: true, force: true }).catch(() => {});
    await rm(certDir, { recursive: true, force: true }).catch(() => {});
  };
  return { url: `https://127.0.0.1:${record.main_port}`, port: record.main_port, stop, log: () => log };
}
