// Server-side cancellation checks for blocking work driven by client aborts.
// A client-side cancel only stops the browser; these scenarios prove the
// server-side blocking task also stops and cleans up (via --verbose logs and
// the temp directory). Shared by ARC-06, EXP-05 and BRW-08.
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep, withServer } from '../support/harness.mjs';

const MIB = 1024 * 1024;
const ZIP_ASSETS = 24;
const NAV_FILES = 20000;

async function freshDir(parent, name) {
  const dir = join(parent, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Real 24 MiB folder + Markdown referencing every asset (slow deflate work). */
async function createZipRoot(parent) {
  const root = await freshDir(parent, 'zip-root');
  const big = await freshDir(root, 'big');
  const chunk = randomBytes(MIB);
  const refs = [];
  for (let i = 0; i < ZIP_ASSETS; i += 1) {
    await writeFile(join(big, `f${i}.bin`), chunk);
    refs.push(`![asset ${i}](big/f${i}.bin)`);
  }
  await writeFile(join(root, 'doc.md'), `# Large assets\n\n${refs.join('\n\n')}\n`);
  return root;
}

/** Real directory with many entries so a nav tree build takes measurable time. */
async function createNavRoot(parent) {
  const root = await freshDir(parent, 'nav-root');
  const many = await freshDir(root, 'many');
  for (let i = 0; i < NAV_FILES; i += 1) {
    await writeFile(join(many, `f${String(i).padStart(5, '0')}.txt`), 'x');
  }
  return root;
}

/** Abort a fetch after `delayMs`; the server sees the connection close. */
async function abortFetch(url, delayMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), delayMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    await response.arrayBuffer().catch(() => {});
  } catch {
    // Expected AbortError after the request is cancelled.
  } finally {
    clearTimeout(timer);
  }
}

async function waitForLog(server, from, needle, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.log().slice(from).includes(needle)) return true;
    await sleep(20);
  }
  return false;
}

async function waitForNoTemp(tmpDir, prefix, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const names = await readdir(tmpDir).catch(() => []);
    if (!names.some((name) => name.startsWith(prefix))) return true;
    await sleep(20);
  }
  return false;
}

async function assertServerHealthy(server) {
  const res = await fetch(`${server.url}/`);
  await res.arrayBuffer().catch(() => {});
  return res.status === 200;
}

async function startVerboseServer(root, tmpDir, fn) {
  return withServer(
    { root, noSettings: true, extraArgs: ['--verbose'], env: { TMPDIR: tmpDir } },
    fn,
  );
}

export async function assertFolderZipServerCancel(t, ctx) {
  const work = await freshDir(ctx.fixtureTempDir, 'folder-zip-server-cancel');
  const root = await createZipRoot(work);
  const tmpDir = await freshDir(work, 'tmp');
  try {
    await startVerboseServer(root, tmpDir, async (server) => {
      const from = server.log().length;
      await abortFetch(`${server.url}/big/?download=zip&prepare=1`, 20);
      t.eq('folder zip server cancels the blocking build when the client aborts', await waitForLog(server, from, 'directory_zip: 请求已取消（客户端断开）'), true);
      t.eq('cancelled folder zip removes its temp archive', await waitForNoTemp(tmpDir, 'mirador-zip-'), true);
      t.eq('server stays healthy after a cancelled folder zip build', await assertServerHealthy(server), true);
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Real directory with 20k subdirectories (40k entries) so a preflight walk takes measurable time. */
async function createManyEntriesRoot(parent) {
  const root = await freshDir(parent, 'many-entries-root');
  const many = await freshDir(root, 'many');
  const pending = [];
  for (let d = 0; d < 20000; d += 1) {
    const dir = join(many, `d${String(d).padStart(5, '0')}`);
    await mkdir(dir);
    pending.push(writeFile(join(dir, 'f.txt'), 'x'));
    if (pending.length >= 500) await Promise.all(pending.splice(0));
  }
  await Promise.all(pending);
  return root;
}

export async function assertFolderZipCheckServerCancel(t, ctx) {
  const work = await freshDir(ctx.fixtureTempDir, 'folder-zip-check-server-cancel');
  const root = await createManyEntriesRoot(work);
  const tmpDir = await freshDir(work, 'tmp');
  try {
    await startVerboseServer(root, tmpDir, async (server) => {
      // Measure a full preflight first so the abort lands while the walk is still running.
      const started = performance.now();
      const full = await fetch(`${server.url}/many/?download=zip&check=1`);
      const fullJson = await full.json();
      const fullMs = Math.round(performance.now() - started);
      t.eq('folder zip preflight walk is slow enough to abort mid-flight', [full.status, Array.isArray(fullJson.skipped), fullMs > 20], [200, true, true], `fullMs=${fullMs}`);
      const from = server.log().length;
      const delay = Math.min(30, Math.max(4, Math.floor(fullMs / 6)));
      const cancelStarted = performance.now();
      await abortFetch(`${server.url}/many/?download=zip&check=1`, delay);
      const cancelled = await waitForLog(server, from, 'directory_zip_check: 请求已取消（客户端断开）');
      t.eq('folder zip preflight cancels the blocking walk when the client aborts', cancelled, true, server.log().slice(from));
      // A walk that ignored the token would log at about fullMs; stopping at
      // entry boundaries returns far sooner than a full traversal.
      const cancelMs = Math.round(performance.now() - cancelStarted);
      t.eq('folder zip preflight cancellation stops before the full walk finishes', cancelled && cancelMs < Math.floor(fullMs * 0.75), true, `fullMs=${fullMs} cancelMs=${cancelMs} delay=${delay}`);
      t.eq('cancelled preflight creates no temp zip archive', await waitForNoTemp(tmpDir, 'mirador-zip-'), true);
      t.eq('server stays healthy after a cancelled preflight walk', await assertServerHealthy(server), true);
      // A cancelled walk must not wedge the route: a later check still succeeds.
      const retry = await fetch(`${server.url}/many/?download=zip&check=1`);
      const retryJson = await retry.json();
      t.eq('folder zip preflight still answers after a cancelled walk', [retry.status, Array.isArray(retryJson.skipped)], [200, true]);
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export async function assertOfflineServerCancel(t, ctx) {
  const work = await freshDir(ctx.fixtureTempDir, 'offline-server-cancel');
  const root = await createZipRoot(work);
  const tmpDir = await freshDir(work, 'tmp');
  try {
    await startVerboseServer(root, tmpDir, async (server) => {
      const from = server.log().length;
      await abortFetch(`${server.url}/doc.md?__mirador=offline&prepare=1`, 20);
      t.eq('offline package server cancels the blocking build when the client aborts', await waitForLog(server, from, 'offline: 请求已取消（客户端断开）'), true);
      t.eq('cancelled offline package removes its temp archive', await waitForNoTemp(tmpDir, 'mirador-offline-'), true);
      t.eq('server stays healthy after a cancelled offline package build', await assertServerHealthy(server), true);
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export async function assertNavServerCancel(t, ctx) {
  const work = await freshDir(ctx.fixtureTempDir, 'nav-server-cancel');
  const root = await createNavRoot(work);
  const tmpDir = await freshDir(work, 'tmp');
  try {
    await startVerboseServer(root, tmpDir, async (server) => {
      // Measure a full build so the abort lands while the tree is still being built.
      const started = performance.now();
      const full = await fetch(`${server.url}/_nav?__mirador=nav`);
      await full.arrayBuffer();
      const fullMs = Math.round(performance.now() - started);
      t.eq('nav tree build is slow enough to abort mid-flight', [full.status, fullMs > 5], [200, true]);
      const from = server.log().length;
      const delay = Math.min(20, Math.max(2, Math.floor(fullMs / 4)));
      await abortFetch(`${server.url}/_nav?__mirador=nav`, delay);
      t.eq('nav tree build cancels when the client aborts', await waitForLog(server, from, 'nav: 请求已取消（客户端断开）'), true);
      t.eq('server stays healthy after a cancelled nav build', await assertServerHealthy(server), true);
    });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
