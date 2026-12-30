// HTTP polling and request helpers shared by integration scenarios.
import net from 'node:net';
import os from 'node:os';
import { sleep } from './common.mjs';

/** Non-loopback IPv4 addresses currently assigned to this host. */
export function nonLoopbackIPv4s() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      const family = entry.family === 'IPv4' || entry.family === 4;
      if (family && !entry.internal) addresses.push(entry.address);
    }
  }
  return [...new Set(addresses)];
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
