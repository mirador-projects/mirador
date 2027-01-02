// SEC-11: connection protection and heavy-task admission runtime behavior.
// Covers global max connections/read timeout, package/search hard caps and
// busy JSON copy, and slow active downloads surviving the read timeout.
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep, withServer } from '../../support/harness.mjs';
import { closeSocket, openIdleSocket, rawExchange } from './_http-helpers.mjs';

function rawGet(port, path, timeoutMs = 3000) {
  return rawExchange(port, `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`, { timeoutMs });
}

function waitSocketClose(socket, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (closed) => {
      if (settled) return;
      settled = true;
      resolve(closed);
    };
    socket.once('close', () => finish(true));
    socket.once('error', () => finish(true));
    setTimeout(() => finish(false), timeoutMs);
  });
}

function slowDownload(port, path, pauseMs) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let data = Buffer.alloc(0);
    let paused = false;
    const timer = setTimeout(() => { socket.destroy(); resolve(data); }, 9000);
    socket.on('connect', () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
    });
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (!paused && data.includes('\r\n\r\n')) {
        paused = true;
        socket.pause();
        setTimeout(() => socket.resume(), pauseMs);
      }
    });
    socket.on('close', () => { clearTimeout(timer); resolve(data); });
    socket.on('error', () => { clearTimeout(timer); resolve(data); });
  });
}

async function connectionProtection(t) {
  const work = await mkdtemp(join(tmpdir(), 'mirador-sec11-conn-'));
  const root = join(work, 'root');
  const marker = 'SEC11-BIG-END-MARKER';
  const big = Buffer.concat([randomBytes(2 * 1024 * 1024), Buffer.from(marker)]);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'doc.md'), '# SEC-11\n\nhello\n');
  await writeFile(join(root, 'big.bin'), big);
  try {
    // Global connection cap: the harness startup fetch leaves one keep-alive
    // connection behind, so wait past the 1s read timeout then hold the only
    // allowed slot with an idle socket.
    await withServer({
      root, noSettings: true,
      extraArgs: ['--max-connections', '1', '--connection-read-timeout', '1'],
    }, async (server) => {
      await sleep(1500);
      const idle = await openIdleSocket(server.port);
      const rejected = await rawGet(server.port, '/doc.md', 2000);
      // The server closes over-cap connections without an HTTP response; the
      // raw parser reports status 0 and closed=true.
      t.eq('SEC-11 max-connections rejects the next connection', [rejected.status ?? 0, rejected.closed, rejected.raw.length], [0, true, 0]);
      await closeSocket(idle);
      await sleep(250);
      const normal = await rawGet(server.port, '/doc.md');
      t.eq('SEC-11 a slot freed after close serves the next request', normal.status, 200);
      t.includes('SEC-11 normal page still works under the cap', normal.body, 'hello');
    });

    await withServer({
      root, noSettings: true,
      extraArgs: ['--max-connections', '8', '--connection-read-timeout', '1'],
    }, async (server) => {
      // Idle keep-alive connection closes at the read timeout.
      const idle = await openIdleSocket(server.port);
      const idleStart = Date.now();
      const idleClosed = await waitSocketClose(idle, 4000);
      const idleMs = Date.now() - idleStart;
      t.eq('SEC-11 idle connection closes at the read timeout', [idleClosed, idleMs >= 700 && idleMs <= 3500], [true, true]);
      await closeSocket(idle);

      // Partial request headers are closed at the same timeout.
      const slow = net.connect(server.port, '127.0.0.1');
      await new Promise((resolve, reject) => { slow.once('connect', resolve); slow.once('error', reject); });
      const partialStart = Date.now();
      slow.write('GET /doc.md HTTP/1.1\r\nHost: 127.0.0.1\r\n');
      const partialClosed = await waitSocketClose(slow, 4000);
      const partialMs = Date.now() - partialStart;
      t.eq('SEC-11 slow request headers close at the read timeout', [partialClosed, partialMs >= 700 && partialMs <= 3500], [true, true]);

      // An active response is not cut by the header/idle read timeout.
      const slowBody = await slowDownload(server.port, '/big.bin', 1500);
      t.includes('SEC-11 active slow download survives the read timeout', slowBody.toString('latin1'), marker);
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function packageBusy(t) {
  const work = await mkdtemp(join(tmpdir(), 'mirador-sec11-pack-'));
  const root = join(work, 'root');
  await mkdir(join(root, 'big'), { recursive: true });
  await writeFile(join(root, 'doc.md'), '# SEC-11\n');
  await writeFile(join(root, 'big', 'large.bin'), randomBytes(48 * 1024 * 1024));
  try {
    await withServer({
      root, noSettings: true,
      extraArgs: ['--package-concurrency', '1', '--task-queue-limit', '0', '--task-wait-timeout', '0'],
    }, async (server) => {
      const url = `${server.url}/big/?download=zip&prepare=1`;
      const first = fetch(url).catch((error) => ({ status: 0, error }));
      await sleep(30);
      const second = await fetch(url);
      const secondText = await second.text();
      t.eq('SEC-11 package hard cap returns 503 when full', second.status, 503);
      t.eq('SEC-11 package busy sends Retry-After 2', second.headers.get('retry-after'), '2');
      t.includes('SEC-11 package busy uses the busy copy', secondText, '当前操作较多，请稍后重试。');
      const firstResponse = await first;
      t.eq('SEC-11 the first package request still runs', firstResponse.status, 200);
      const token = await firstResponse.json().catch(() => ({}));
      t.eq('SEC-11 the first package request returns a token', typeof token.token, 'string');
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function searchBusy(t) {
  const work = await mkdtemp(join(tmpdir(), 'mirador-sec11-search-'));
  const root = join(work, 'root');
  await mkdir(join(root, 'many'), { recursive: true });
  await writeFile(join(root, 'doc.md'), '# SEC-11\n');
  const body = 'needle\n'.repeat(220_000);
  for (let i = 0; i < 40; i += 1) {
    await writeFile(join(root, 'many', `f${String(i).padStart(2, '0')}.txt`), body);
  }
  try {
    await withServer({
      root, noSettings: true,
      extraArgs: ['--search-concurrency', '1', '--task-queue-limit', '0', '--task-wait-timeout', '0'],
    }, async (server) => {
      const url = `${server.url}/_search?__mirador=search&q=needle&scope=content`;
      const first = await fetch(url, { headers: { accept: 'application/x-ndjson' } });
      t.eq('SEC-11 search stream starts when the single slot is free', first.status, 200);
      const second = await fetch(url, { headers: { accept: 'application/x-ndjson' } });
      const secondText = await second.text();
      t.eq('SEC-11 search hard cap returns 503 while the slot is held', second.status, 503);
      t.eq('SEC-11 search busy sends Retry-After 2', second.headers.get('retry-after'), '2');
      t.includes('SEC-11 search busy uses the busy JSON', secondText, 'busy');
      await first.body?.cancel().catch(() => {});
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function archiveBusy(t) {
  const work = await mkdtemp(join(tmpdir(), 'mirador-sec11-arch-'));
  const root = join(work, 'root');
  const many = join(work, 'many');
  await mkdir(root, { recursive: true });
  await mkdir(many, { recursive: true });
  await writeFile(join(root, 'doc.md'), '# SEC-11\n');
  // A real zip with many small entries keeps extraction busy long enough for
  // two follow-up requests to hit the single-extraction hard cap. 7z is a
  // declared integration prerequisite (same as ARC-03).
  for (let i = 0; i < 10_000; i += 1) {
    await writeFile(join(many, `f${String(i).padStart(5, '0')}.txt`), 'x');
  }
  const zipPath = join(root, 'slow.zip');
  const zip = spawnSync('7z', ['a', '-tzip', '-bd', '-bso0', '-bsp0', zipPath, 'many'], {
    cwd: work, encoding: 'utf8', timeout: 120000,
  });
  if (zip.error || zip.status !== 0) {
    throw new Error(`7z is required to build the SEC-11 slow archive: ${zip.error || zip.stderr}`);
  }
  try {
    await withServer({
      root, noSettings: true,
      extraArgs: ['--archive-extract-concurrency', '1', '--task-queue-limit', '0', '--task-wait-timeout', '0'],
    }, async (server) => {
      const url = `${server.url}/slow.zip/`;
      const first = fetch(url).catch((error) => ({ status: 0, error }));
      await sleep(40);
      const page = await fetch(url, { headers: { accept: 'text/html' } });
      const pageText = await page.text();
      t.eq('SEC-11 archive extraction hard cap returns the busy page', page.status, 503);
      t.eq('SEC-11 archive busy page sends Retry-After 2', page.headers.get('retry-after'), '2');
      t.includes('SEC-11 archive busy page title', pageText, '<h1>当前操作较多</h1>');
      t.includes('SEC-11 archive busy page message', pageText, '正在处理的任务已满，请稍后重试。');
      t.includes('SEC-11 archive busy page advice', pageText, '稍等几秒后再试。');
      const api = await fetch(url, { headers: { accept: 'application/json', 'x-mirador-page': '1' } });
      const apiJson = await api.json().catch(() => ({}));
      t.eq('SEC-11 page API busy returns a structured 503 envelope', [api.status, apiJson.kind, apiJson.status], [503, 'error', 503]);
      t.eq('SEC-11 page API busy keeps the busy message', apiJson.message, '正在处理的任务已满，请稍后重试。');
      const checkBusy = await fetch(`${url}?download=zip&check=1`);
      const checkBusyJson = await checkBusy.json().catch(() => ({}));
      t.eq('SEC-11 archive busy folder-zip preflight keeps the busy JSON shape', [checkBusy.status, checkBusy.headers.get('retry-after'), checkBusyJson.error], [503, '2', '当前操作较多，请稍后重试。']);
      const firstResponse = await first;
      t.eq('SEC-11 the first archive request still completes', firstResponse.status, 200);
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runSec11(t) {
  await connectionProtection(t);
  await packageBusy(t);
  await searchBusy(t);
  await archiveBusy(t);
}
