#!/usr/bin/env node
// Performance / budget benchmark for global search (BRW-10).
//
// Uses a two-root server: `small` (1,000+ files for a complete scan, hidden/
// generated dirs, a >2 MiB path-only file) and `many` (5,200 tiny files to
// force the 5,000-file budget). Measures real HTTP requests against the release
// binary and exits 1 if a budget or contract is violated.
//
// Usage: node tests/perf-search.mjs
//        MIRADOR_BIN=target/release/mirador node tests/perf-search.mjs

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBinary() {
  if (process.env.MIRADOR_BIN) return process.env.MIRADOR_BIN;
  const release = join(REPO, 'target/release/mirador');
  if (existsSync(release) && process.env.MIRADOR_PERF_NO_BUILD === '1') return release;
  const built = spawnSync('cargo', ['build', '--release', '--quiet'], { cwd: REPO, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('cargo build --release failed');
  return release;
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
async function waitHttp(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return true; } catch { /* starting */ }
    await sleep(100);
  }
  return false;
}

async function main() {
  const binary = findBinary();
  const tmp = await mkdtemp(join(tmpdir(), 'mirador-perf-search-'));
  const smallRoot = join(tmp, 'small');
  const manyRoot = join(tmp, 'many');
  const bulk = join(smallRoot, 'bulk');
  await mkdir(bulk, { recursive: true });
  await mkdir(manyRoot, { recursive: true });
  await mkdir(join(smallRoot, '.hidden'), { recursive: true });
  await mkdir(join(smallRoot, 'node_modules'), { recursive: true });
  // 1,000 files across 10 dirs; only 3 contain the benchmark needle.
  for (let d = 0; d < 10; d++) {
    const dir = join(bulk, `dir-${String(d).padStart(2, '0')}`);
    await mkdir(dir, { recursive: true });
    for (let f = 0; f < 100; f++) {
      const body = f === 5 && d < 3
        ? `padding line\nneedle-token 全局搜索基准 line ${d}-${f}\nlast line\n`
        : `padding line ${d}-${f}\nordinary content without the marker\n`;
      await writeFile(join(dir, `file-${String(f).padStart(3, '0')}.txt`), body);
    }
  }
  await writeFile(join(smallRoot, 'hidden-ok.txt'), 'needle-token hidden file is searchable\n');
  await writeFile(join(smallRoot, '.hidden', 'secret.txt'), 'needle-token must be skipped\n');
  await writeFile(join(smallRoot, 'node_modules', 'dep.txt'), 'needle-token skipped generated dir\n');
  // > 2 MiB: filename/path matching only, content not read.
  await writeFile(join(smallRoot, 'huge-needle-token-file.txt'), 'needle-token\n' + 'x'.repeat(2 * 1024 * 1024 + 64));
  // 5,200 tiny files under many/: forces the 5,000-file budget stop.
  const batch = [];
  for (let i = 0; i < 5200; i++) {
    batch.push(writeFile(join(manyRoot, `n-${String(i).padStart(5, '0')}.txt`), `entry ${i}\n`));
    if (batch.length >= 200) { await Promise.all(batch); batch.length = 0; }
  }
  await Promise.all(batch);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(binary, [
    'run', 'perf-search',
    '--root', `small:${smallRoot}`,
    '--root', `many:${manyRoot}`,
    '--host', '127.0.0.1', '--port', String(port),
  ], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, MIRADOR_CONFIG_DIR: join(tmp, 'config') },
  });
  let failed = 0;
  const check = (label, ok, detail) => {
    if (!ok) failed += 1;
    console.log(`  ${ok ? '\x1b[32mok\x1b[0m  ' : '\x1b[31mFAIL\x1b[0m'} ${label}: ${detail}`);
  };
  try {
    if (!(await waitHttp(`${base}/`))) throw new Error('server did not start');
    const search = async (rootName, q) => {
      const started = Date.now();
      const response = await fetch(`${base}/${rootName}/_search?__mirador=search&q=${encodeURIComponent(q)}`);
      const elapsed = Date.now() - started;
      const body = await response.json();
      return { response, body, elapsed };
    };

    // 1) Complete scan in small: 1,000 bulk + hidden file + huge path-only file.
    const cold = await search('small', 'needle-token');
    const warm = await search('small', 'needle-token');
    const paths = warm.body.items.map((item) => item.path);
    check('complete scan status/contract', cold.response.status === 200 && cold.body.partial === false && cold.body.stop === 'complete', `HTTP ${cold.response.status} stop=${cold.body.stop} partial=${cold.body.partial}`);
    check('complete scan latency budget (<= 3000ms)', cold.elapsed <= 3000 && warm.body.tookMs <= 3000, `cold ${cold.elapsed}ms / warm ${warm.elapsed}ms, tookMs=${cold.body.tookMs}/${warm.body.tookMs}`);
    check('matches 3 bulk dirs + hidden root file', paths.includes('bulk/dir-00/file-005.txt') && paths.includes('bulk/dir-02/file-005.txt') && paths.includes('hidden-ok.txt'), `items=${paths.length}`);
    check('hidden/generated dirs skipped', !paths.some((p) => p.startsWith('.hidden/') || p.startsWith('node_modules/')), paths.filter((p) => p.startsWith('.hidden/') || p.startsWith('node_modules/')).join(',') || 'none');
    check('path-only 2 MiB+ file skips content', (() => { const item = warm.body.items.find((x) => x.path === 'huge-needle-token-file.txt'); return item && item.pathMatch === true && item.lineCount === 0 && item.lines.length === 0; })(), JSON.stringify(warm.body.items.find((x) => x.path === 'huge-needle-token-file.txt') || null));
    check('path matches sort before content-only', (() => { const firstContent = warm.body.items.findIndex((x) => !x.pathMatch); const lastPath = warm.body.items.map((x) => x.pathMatch).lastIndexOf(true); return firstContent === -1 || lastPath < firstContent; })(), `pathMatch=${warm.body.items.filter((x) => x.pathMatch).length}, contentOnly=${warm.body.items.filter((x) => !x.pathMatch).length}`);

    // 2) 5,000-file budget under many/: no match, so it must stop before traversing all 5,200 files.
    const manyRes = await search('many', 'unlikely-needle-zzz');
    check('5000-file budget marks partial', manyRes.response.status === 200 && manyRes.body.partial === true && (manyRes.body.stop === 'files' || manyRes.body.stop === 'time'), `stop=${manyRes.body.stop} partial=${manyRes.body.partial} scanned=${manyRes.body.scannedFiles} elapsed=${manyRes.elapsed}ms`);
    check('budget scan bounded by ~3s', manyRes.elapsed <= 4500, `${manyRes.elapsed}ms`);

    // 3) Empty query is rejected as JSON 400 without scanning.
    const empty = await fetch(`${base}/small/_search?__mirador=search&q=%20%20`);
    const emptyBody = await empty.json();
    check('empty query JSON 400', empty.status === 400 && emptyBody.error === 'empty_query', `HTTP ${empty.status} body=${JSON.stringify(emptyBody)}`);

    console.log(`\nsummary: complete cold=${cold.elapsed}ms warm=${warm.elapsed}ms tookMs=${warm.body.tookMs} scanned=${warm.body.scannedFiles}; budget stop=${manyRes.body.stop} scanned=${manyRes.body.scannedFiles} elapsed=${manyRes.elapsed}ms`);
  } finally {
    server.kill('SIGKILL');
    await sleep(200);
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
  if (failed > 0) process.exit(1);
  console.log('\nsearch performance budgets passed');
}

main().catch((error) => { console.error(error.stack || error.message); process.exit(2); });
