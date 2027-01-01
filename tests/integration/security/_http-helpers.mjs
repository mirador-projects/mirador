// Raw HTTP/TLS helpers for tests/integration/security/http.mjs (SEC-06..SEC-09).
//
// fetch() hides redirect hops, auto-decompresses, always sends Accept and
// refuses self-signed certificates, so the header/compression/TLS matrices use
// real node:net / node:tls sockets instead. Helpers are prefixed with `_` so
// the feature runner never treats this file as a scenario module.
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { freePort, readRuntimeRecords, sleep } from '../../support/harness.mjs';
import {
  globalSettingsStopPath,
  parseSettingsLinkJson,
  settingsStopPath,
  settingsUnitKey,
} from '../../support/runtime-contract.mjs';

export { sleep };

/** Exact sandbox CSP carried by every image/svg+xml response. */
export const SVG_SANDBOX_CSP = 'sandbox allow-top-navigation-by-user-activation';

export async function waitFor(predicate, { timeoutMs = 6000, intervalMs = 50, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await predicate();
      if (last) return last;
    } catch (error) {
      last = error?.message || String(error);
    }
    await sleep(intervalMs);
  }
  throw new Error(`timed out waiting for ${label} (last=${JSON.stringify(last)})`);
}

export function parseRaw(raw) {
  const sep = raw.indexOf('\r\n\r\n');
  if (sep < 0) {
    return { status: 0, statusLine: '', headers: {}, body: raw, text: raw.toString('utf8') };
  }
  const head = raw.subarray(0, sep).toString('latin1').split('\r\n');
  const statusLine = head[0] || '';
  const status = Number(statusLine.split(' ')[1]) || 0;
  const headers = {};
  for (const line of head.slice(1)) {
    const index = line.indexOf(':');
    if (index <= 0) continue;
    const name = line.slice(0, index).toLowerCase();
    const value = line.slice(index + 1).trim();
    headers[name] = headers[name] ? `${headers[name]}, ${value}` : value;
  }
  let body = raw.subarray(sep + 4);
  if ((headers['transfer-encoding'] || '').toLowerCase().includes('chunked')) {
    body = decodeChunked(body);
  }
  return { status, statusLine, headers, body, text: body.toString('utf8') };
}

function decodeChunked(buffer) {
  const chunks = [];
  let offset = 0;
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    const sizeText = buffer.subarray(offset, lineEnd).toString('latin1').split(';')[0].trim();
    const size = Number.parseInt(sizeText, 16);
    offset = lineEnd + 2;
    if (!Number.isFinite(size) || size <= 0) break;
    chunks.push(buffer.subarray(offset, offset + size));
    offset += size + 2;
  }
  return Buffer.concat(chunks);
}

/** Send raw bytes over TCP or TLS and collect everything until close/timeout. */
export function rawExchange(port, raw, { useTls = false, timeoutMs = 6000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let data = Buffer.alloc(0);
    let settled = false;
    let timedOut = false;
    let closed = false;
    const socket = useTls
      ? tls.connect({ port, host: '127.0.0.1', servername: 'localhost', rejectUnauthorized: false })
      : net.connect(port, '127.0.0.1');
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        raw: data,
        ...parseRaw(data),
        elapsedMs: Date.now() - started,
        timedOut,
        closed,
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      socket.destroy();
      finish();
    }, timeoutMs);
    socket.on(useTls ? 'secureConnect' : 'connect', () => {
      socket.write(raw);
    });
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
    });
    socket.on('end', () => {
      closed = true;
      finish();
    });
    socket.on('close', () => {
      closed = true;
      finish();
    });
    socket.on('error', () => {
      closed = true;
      finish();
    });
  });
}

/** Build and send an HTTP/1.1 request; returns parsed status/headers/body. */
export async function httpRequest(
  port,
  method,
  path,
  {
    headers = {},
    body = null,
    host = '127.0.0.1',
    omitHost = false,
    useTls = false,
    timeoutMs = 6000,
  } = {},
) {
  const entries = Object.entries(headers).filter(([, value]) => value !== undefined && value !== null);
  const hasHost = entries.some(([key]) => key.toLowerCase() === 'host');
  let head = `${method} ${path} HTTP/1.1\r\n`;
  if (!hasHost && !omitHost) head += `Host: ${host}:${port}\r\n`;
  for (const [key, value] of entries) head += `${key}: ${value}\r\n`;
  const bodyBuffer = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  if (bodyBuffer && !entries.some(([key]) => key.toLowerCase() === 'content-length')) {
    head += `Content-Length: ${bodyBuffer.length}\r\n`;
  }
  if (!entries.some(([key]) => key.toLowerCase() === 'connection')) head += 'Connection: close\r\n';
  head += '\r\n';
  const raw = Buffer.concat([Buffer.from(head, 'latin1'), bodyBuffer ?? Buffer.alloc(0)]);
  return rawExchange(port, raw, { useTls, timeoutMs });
}

export const get = (port, path, options = {}) => httpRequest(port, 'GET', path, options);
export const head = (port, path, options = {}) => httpRequest(port, 'HEAD', path, options);

export function gunzip(buffer) {
  return zlib.gunzipSync(buffer);
}

export function brotli(buffer) {
  return zlib.brotliDecompressSync(buffer);
}

export function header(headers, name) {
  return headers[String(name).toLowerCase()];
}

export function hasHeader(headers, name) {
  return Object.hasOwn(headers, String(name).toLowerCase());
}

/** Open an idle TCP connection (sends nothing) to prove a peer does not block. */
export function openIdleSocket(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

export function closeSocket(socket) {
  return new Promise((resolve) => {
    if (!socket || socket.destroyed) return resolve();
    socket.once('close', resolve);
    socket.destroy();
    setTimeout(resolve, 300);
  });
}

/** Find a free port whose +1 neighbour is also free (for default HTML port). */
export async function freePortPair() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const base = await freePort();
    if (base >= 65535) continue;
    const probe = net.createServer();
    const ok = await new Promise((resolve) => {
      probe.once('error', () => resolve(false));
      probe.listen(base + 1, '127.0.0.1', () => resolve(true));
    });
    if (!ok) continue;
    await new Promise((resolve) => probe.close(resolve));
    return base;
  }
  throw new Error('could not find two consecutive free ports');
}

export async function portClosed(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      const done = (value) => {
        socket.destroy();
        resolve(value);
      };
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
      setTimeout(() => done(false), 300);
    });
    if (!open) return true;
    await sleep(60);
  }
  return false;
}

export function runCli(binary, args, { env = {}, timeout = 15000 } = {}) {
  return spawnSync(binary, args, {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout,
  });
}

/** Generate a settings link for a running TLS/HTTP unit and return URL parts. */
export function settingsLink(binary, configDir, unitName) {
  const result = runCli(binary, ['settings-link', unitName, '--json'], { env: { MIRADOR_CONFIG_DIR: configDir } });
  if (result.status !== 0) {
    throw new Error(`settings-link failed: ${result.stderr || result.stdout}`);
  }
  const parsed = parseSettingsLinkJson(result.stdout, { command: 'mirador settings-link --json' });
  const url = parsed.url;
  return {
    link: parsed.link,
    url,
    port: Number(url.port),
    host: url.host,
    path: `${url.pathname}${url.search}`,
  };
}

export async function stopSettingsProcess(configDir, unitName, port) {
  try {
    await writeFile(settingsStopPath(configDir, settingsUnitKey(unitName)), '');
  } catch { /* ignore */ }
  if (port) await portClosed(port, 5000);
  else await sleep(600);
}

/**
 * Start the real binary with `--tls-cert/--tls-key` and wait until the HTTPS
 * main listener answers. The shared harness startServer() waits with plain
 * `fetch(http://...)`, which cannot become ready for a TLS-only listener.
 */
async function startTlsServerOnce({
  binary,
  root,
  cert,
  key,
  extraArgs = [],
  env = {},
  port: requestedPort,
  configDir: providedConfigDir,
  unitName,
  timeoutMs = 15000,
}) {
  const port = requestedPort ?? await freePort();
  const configDir = providedConfigDir ?? await mkdtemp(join(tmpdir(), 'mirador-tls-config-'));
  const name = unitName || `tls${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const flags = ['run', name, '--host', '127.0.0.1', '--port', String(port), '--root', root];
  flags.push('--tls-cert', cert, '--tls-key', key, ...extraArgs);
  const child = spawn(binary, flags, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  let exited = false;
  let exitCode = null;
  child.once('exit', (code) => { exited = true; exitCode = code; });
  let record = null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited) {
      if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
      throw new Error(`TLS server exited early (${exitCode}): ${stderr || stdout}`);
    }
    try {
      const records = await readRuntimeRecords(configDir);
      record = records.find((entry) => entry.pid === child.pid) || null;
      if (record) {
        const mainPort = record.main_port || port;
        const probe = await httpRequest(mainPort, 'GET', '/', { useTls: true, timeoutMs: 1200 });
        if (probe.status > 0 && probe.status < 500 && !probe.timedOut) break;
      }
    } catch { /* still starting */ }
    await sleep(60);
  }
  if (!record || exited) {
    try { child.kill(); } catch { /* already gone */ }
    if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
    throw new Error(`TLS server did not start: ${stderr || stdout}`);
  }
  const mainPort = record.main_port || port;
  const stop = async () => {
    try { await writeFile(settingsStopPath(configDir, settingsUnitKey(name)), ''); } catch { /* ignore */ }
    try { await writeFile(globalSettingsStopPath(configDir), ''); } catch { /* ignore */ }
    if (!exited) {
      try { child.kill(); } catch { /* already gone */ }
      await new Promise((resolve) => {
        if (exited) return resolve();
        child.once('exit', resolve);
        setTimeout(resolve, 1500);
      });
    }
    if (!providedConfigDir) await rm(configDir, { recursive: true, force: true }).catch(() => {});
  };
  return {
    port: mainPort,
    record,
    configDir,
    unitName: name,
    child,
    url: `https://127.0.0.1:${mainPort}`,
    logs: () => stderr,
    out: () => stdout,
    stop,
  };
}

/**
 * Start a TLS server, retrying the ephemeral main port when another concurrent
 * feature module grabbed it first. Explicit ports are not retried because the
 * caller asserts those values.
 */
export async function startTlsServer(options = {}) {
  const attempts = options.requestedPort ? 1 : 4;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await startTlsServerOnce(options);
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error);
      const retryable = !options.requestedPort
        && /已被占用|Address already in use|exited early/.test(message);
      if (!retryable || attempt + 1 >= attempts) throw error;
      await sleep(120 + attempt * 100);
    }
  }
  throw lastError;
}

export async function writeFixtureFile(root, relative, content) {
  const path = join(root, relative);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return path;
}

export async function readFixture(root, relative) {
  return readFile(join(root, relative));
}

export function unixOnly(ctx) {
  return process.platform !== 'win32';
}
