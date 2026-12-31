#!/usr/bin/env node
// Performance / budget benchmark for global search (BRW-10).
//
// Uses a three-root server: `small` (1,000+ files for a complete scan, hidden/
// and generated dirs searched like the directory listing, a >2 MiB path-only
// file and directory-name hits), `many` (5,200 tiny files to force the
// 5,000-file budget) and `pages` (120 matching files for 50/50/20 pagination).
// Measures real HTTP requests against the release binary and exits 1 if a
// budget or contract is violated.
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
  const pagesRoot = join(tmp, 'pages');
  const bulk = join(smallRoot, 'bulk');
  await mkdir(bulk, { recursive: true });
  await mkdir(manyRoot, { recursive: true });
  await mkdir(pagesRoot, { recursive: true });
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
  await writeFile(join(smallRoot, '.hidden', 'secret.txt'), 'needle-token hidden dir is searchable\n');
  await writeFile(join(smallRoot, 'node_modules', 'dep.txt'), 'needle-token generated dir is searchable\n');
  // > 2 MiB: filename/path matching only, content not read.
  await writeFile(join(smallRoot, 'huge-needle-token-file.txt'), 'needle-token\n' + 'x'.repeat(2 * 1024 * 1024 + 64));
  // 5,200 tiny files under many/: forces the 5,000-file budget stop.
  const batch = [];
  for (let i = 0; i < 5200; i++) {
    batch.push(writeFile(join(manyRoot, `n-${String(i).padStart(5, '0')}.txt`), `entry ${i}\n`));
    if (batch.length >= 200) { await Promise.all(batch); batch.length = 0; }
  }
  await Promise.all(batch);
  // 120 matching files under pages/: exactly 50 + 50 + 20 across three pages.
  for (let i = 0; i < 120; i++) {
    await writeFile(join(pagesRoot, `p-${String(i).padStart(3, '0')}.txt`), `page-needle entry ${i}\n`);
  }

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(binary, [
    'run', 'perf-search',
    '--root', `small:${smallRoot}`,
    '--root', `many:${manyRoot}`,
    '--root', `pages:${pagesRoot}`,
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
    const search = async (rootName, q, scope) => {
      const started = Date.now();
      const scopeParam = scope ? `&scope=${scope}` : '';
      const response = await fetch(`${base}/${rootName}/_search?__mirador=search&q=${encodeURIComponent(q)}${scopeParam}`);
      const elapsed = Date.now() - started;
      const body = await response.json();
      return { response, body, elapsed };
    };
    const searchCursor = async (rootName, q, cursor, scope) => {
      const started = Date.now();
      const scopeParam = scope ? `&scope=${scope}` : '';
      const response = await fetch(`${base}/${rootName}/_search?__mirador=search&q=${encodeURIComponent(q)}${scopeParam}&cursor=${encodeURIComponent(cursor)}`);
      const elapsed = Date.now() - started;
      const body = await response.json();
      return { response, body, elapsed };
    };

    // 1) Complete scan in small: 1,000 bulk + hidden/generated files + huge path-only file.
    const cold = await search('small', 'needle-token');
    const warm = await search('small', 'needle-token');
    const paths = warm.body.items.map((item) => item.path);
    check('complete scan status/contract', cold.response.status === 200 && cold.body.partial === false && cold.body.stop === 'complete', `HTTP ${cold.response.status} stop=${cold.body.stop} partial=${cold.body.partial}`);
    check('complete scan latency budget (<= 3000ms)', cold.elapsed <= 3000 && warm.body.tookMs <= 3000, `cold ${cold.elapsed}ms / warm ${warm.elapsed}ms, tookMs=${cold.body.tookMs}/${warm.body.tookMs}`);
    check('matches 3 bulk dirs + hidden root file', paths.includes('bulk/dir-00/file-005.txt') && paths.includes('bulk/dir-02/file-005.txt') && paths.includes('hidden-ok.txt'), `items=${paths.length}`);
    check('hidden/generated dirs searched like the directory listing', paths.includes('.hidden/secret.txt') && paths.includes('node_modules/dep.txt') && paths.length === 7 && warm.body.scannedFiles === 1004, `items=${paths.length} scanned=${warm.body.scannedFiles} hidden=${paths.filter((p) => p.startsWith('.hidden/') || p.startsWith('node_modules/')).join(',') || 'none'}`);
    // Directory names are hits too: a generated directory and its child file,
    // with parent-directory hrefs under the current root prefix.
    const dirHits = await search('small', 'node_modules');
    check('directory names are results with parent-directory hrefs', dirHits.body.items.length === 2 && dirHits.body.items[0].kind === 'dir' && dirHits.body.items[0].path === 'node_modules' && dirHits.body.items[0].href === '/small/' && dirHits.body.items[0].lineCount === 0 && dirHits.body.items[0].lines.length === 0 && dirHits.body.items[1].kind === 'file' && dirHits.body.items[1].path === 'node_modules/dep.txt' && dirHits.body.items[1].href === '/small/node_modules/', `items=${dirHits.body.items.map((item) => `${item.kind}:${item.path}->${item.href}`).join(' ')}`);
    check('path-only 2 MiB+ file skips content', (() => { const item = warm.body.items.find((x) => x.path === 'huge-needle-token-file.txt'); return item && item.pathMatch === true && item.lineCount === 0 && item.lines.length === 0; })(), JSON.stringify(warm.body.items.find((x) => x.path === 'huge-needle-token-file.txt') || null));
    check('path matches sort before content-only', (() => { const firstContent = warm.body.items.findIndex((x) => !x.pathMatch); const lastPath = warm.body.items.map((x) => x.pathMatch).lastIndexOf(true); return firstContent === -1 || lastPath < firstContent; })(), `pathMatch=${warm.body.items.filter((x) => x.pathMatch).length}, contentOnly=${warm.body.items.filter((x) => !x.pathMatch).length}`);

    // 1b) Scope benchmarks: name scope walks paths only and ranks globally; content scope
    // returns only files with matched content lines.
    const nameHits = await search('small', 'node_modules', 'name');
    check('name scope ranks the directory first with parent hrefs and no content lines', nameHits.body.items.length === 2 && nameHits.body.items[0].kind === 'dir' && nameHits.body.items[0].path === 'node_modules' && nameHits.body.items[0].href === '/small/' && nameHits.body.items[0].lineCount === 0 && nameHits.body.items[0].lines.length === 0 && nameHits.body.items[1].kind === 'file' && nameHits.body.items[1].path === 'node_modules/dep.txt' && nameHits.body.items[1].href === '/small/node_modules/', `items=${nameHits.body.items.map((item) => `${item.kind}:${item.path}->${item.href}`).join(' ')}`);
    const nameOnly = await search('small', 'needle-token', 'name');
    check('name scope excludes content-only files and path-only content lines', nameOnly.body.items.length === 1 && nameOnly.body.items[0].path === 'huge-needle-token-file.txt' && nameOnly.body.items[0].kind === 'file' && nameOnly.body.items[0].lineCount === 0 && nameOnly.body.items[0].lines.length === 0 && nameOnly.body.stop === 'complete', `items=${nameOnly.body.items.map((item) => item.path).join(',')}`);
    const contentOnly = await search('small', 'needle-token', 'content');
    check('content scope returns only content hits (no directory rows, no path-only huge file)', contentOnly.body.items.length === 6 && contentOnly.body.items.every((item) => item.kind === 'file' && item.lineCount > 0 && item.lines.length > 0) && !contentOnly.body.items.some((item) => item.path === 'huge-needle-token-file.txt') && contentOnly.body.scannedFiles === 1004, `items=${contentOnly.body.items.map((item) => item.path).join(',')} scanned=${contentOnly.body.scannedFiles}`);
    check('name scope latency on 1,004 files is bounded (<= 3000ms)', nameHits.elapsed <= 3000 && nameHits.body.tookMs <= 3000, `elapsed=${nameHits.elapsed}ms tookMs=${nameHits.body.tookMs}`);

    // 2) 5,000-file budget under many/: no match, so it must stop before traversing all 5,200 files.
    const manyRes = await search('many', 'unlikely-needle-zzz');
    check('5000-file budget marks partial', manyRes.response.status === 200 && manyRes.body.partial === true && (manyRes.body.stop === 'files' || manyRes.body.stop === 'time'), `stop=${manyRes.body.stop} partial=${manyRes.body.partial} scanned=${manyRes.body.scannedFiles} elapsed=${manyRes.elapsed}ms`);
    check('budget scan bounded by ~3s', manyRes.elapsed <= 4500, `${manyRes.elapsed}ms`);
    check('budget page one returns a cursor', manyRes.body.hasMore === true && typeof manyRes.body.nextCursor === 'string' && manyRes.body.nextCursor.startsWith('v2.all.5001.'), `hasMore=${manyRes.body.hasMore} cursor=${String(manyRes.body.nextCursor).slice(0, 12)}…`);
    const manyPage2 = await searchCursor('many', 'unlikely-needle-zzz', manyRes.body.nextCursor);
    check('budget page two resumes after the skipped prefix without re-counting it', manyPage2.response.status === 200 && manyPage2.body.partial === false && manyPage2.body.stop === 'complete' && manyPage2.body.scannedFiles === 200 && manyPage2.body.hasMore === false && manyPage2.body.nextCursor === null, `status=${manyPage2.response.status} stop=${manyPage2.body.stop} partial=${manyPage2.body.partial} scanned=${manyPage2.body.scannedFiles} items=${manyPage2.body.items.length} elapsed=${manyPage2.elapsed}ms`);
    check('budget page two latency bounded (<= 3000ms)', manyPage2.elapsed <= 3000 && manyPage2.body.tookMs <= 3000, `${manyPage2.elapsed}ms tookMs=${manyPage2.body.tookMs}`);

    // 2b) Pagination over 120 matching files: 50/50/20 with fresh per-page budgets.
    const pageOne = await search('pages', 'page-needle');
    check('pagination page one holds 50 files with a cursor', pageOne.response.status === 200 && pageOne.body.items.length === 50 && pageOne.body.hasMore === true && pageOne.body.partial === false && pageOne.body.stop === 'results' && typeof pageOne.body.nextCursor === 'string', `items=${pageOne.body.items.length} stop=${pageOne.body.stop} partial=${pageOne.body.partial} hasMore=${pageOne.body.hasMore} elapsed=${pageOne.elapsed}ms`);
    const pageTwo = await searchCursor('pages', 'page-needle', pageOne.body.nextCursor);
    check('pagination page two holds 50 fresh files with a cursor', pageTwo.response.status === 200 && pageTwo.body.items.length === 50 && pageTwo.body.hasMore === true && pageTwo.body.partial === false && pageTwo.body.items[0].path === 'p-050.txt', `items=${pageTwo.body.items.length} first=${pageTwo.body.items[0]?.path} hasMore=${pageTwo.body.hasMore} elapsed=${pageTwo.elapsed}ms`);
    const pageThree = await searchCursor('pages', 'page-needle', pageTwo.body.nextCursor);
    check('pagination page three completes with 20 files and no cursor', pageThree.response.status === 200 && pageThree.body.items.length === 20 && pageThree.body.hasMore === false && pageThree.body.nextCursor === null && pageThree.body.stop === 'complete' && pageThree.body.partial === false && pageThree.body.items[19].path === 'p-119.txt', `items=${pageThree.body.items.length} stop=${pageThree.body.stop} hasMore=${pageThree.body.hasMore} elapsed=${pageThree.elapsed}ms`);

    // 2c) Scope pagination on the 120-file root: name offset pages and content walk pages.
    const namePageOne = await search('pages', 'p-', 'name');
    const nameCursor1 = namePageOne.body.nextCursor;
    check('name scope page one holds 50 ranked files with a v2.name offset cursor', namePageOne.body.items.length === 50 && namePageOne.body.stop === 'results' && namePageOne.body.hasMore === true && typeof nameCursor1 === 'string' && nameCursor1.startsWith('v2.name.50.') && namePageOne.body.items[0].path === 'p-000.txt' && namePageOne.body.items.every((item) => item.kind === 'file' && item.lineCount === 0), `items=${namePageOne.body.items.length} cursor=${String(nameCursor1).slice(0, 14)}…`);
    const namePageTwo = await searchCursor('pages', 'p-', nameCursor1, 'name');
    const namePageThree = await searchCursor('pages', 'p-', namePageTwo.body.nextCursor, 'name');
    check('name scope offset pagination covers 120 files as 50/50/20 without gaps', namePageOne.body.items.length === 50 && namePageTwo.body.items.length === 50 && namePageThree.body.items.length === 20 && namePageThree.body.stop === 'complete' && namePageThree.body.nextCursor === null && namePageThree.body.items[19].path === 'p-119.txt', `pages=${namePageOne.body.items.length}/${namePageTwo.body.items.length}/${namePageThree.body.items.length} last=${namePageThree.body.items[19]?.path}`);
    check('name scope page latency bounded (<= 3000ms)', [namePageOne, namePageTwo, namePageThree].every((page) => page.elapsed <= 3000), `${namePageOne.elapsed}/${namePageTwo.elapsed}/${namePageThree.elapsed}ms`);
    const contentPageOne = await search('pages', 'page-needle', 'content');
    const contentCursor1 = contentPageOne.body.nextCursor;
    check('content scope page one holds 50 content files with a v2.content walk cursor', contentPageOne.body.items.length === 50 && contentPageOne.body.stop === 'results' && contentPageOne.body.hasMore === true && typeof contentCursor1 === 'string' && contentCursor1.startsWith('v2.content.51.') && contentPageOne.body.items.every((item) => item.kind === 'file' && item.lineCount > 0 && item.lines.length > 0), `items=${contentPageOne.body.items.length} cursor=${String(contentCursor1).slice(0, 14)}…`);
    const contentPageTwo = await searchCursor('pages', 'page-needle', contentCursor1, 'content');
    const contentPageThree = await searchCursor('pages', 'page-needle', contentPageTwo.body.nextCursor, 'content');
    check('content scope walk pagination covers 120 files as 50/50/20 without gaps', contentPageOne.body.items.length === 50 && contentPageTwo.body.items.length === 50 && contentPageThree.body.items.length === 20 && contentPageThree.body.stop === 'complete' && contentPageThree.body.nextCursor === null && contentPageThree.body.items[19].path === 'p-119.txt', `pages=${contentPageOne.body.items.length}/${contentPageTwo.body.items.length}/${contentPageThree.body.items.length} last=${contentPageThree.body.items[19]?.path}`);
    const seen = [...pageOne.body.items, ...pageTwo.body.items, ...pageThree.body.items].map((item) => item.path);
    check('pagination pages cover all 120 files exactly once', seen.length === 120 && new Set(seen).size === 120, `seen=${seen.length} unique=${new Set(seen).size}`);
    check('pagination page latency bounded (<= 3000ms)', [pageOne, pageTwo, pageThree].every((page) => page.elapsed <= 3000 && page.body.tookMs <= 3000), `${pageOne.elapsed}/${pageTwo.elapsed}/${pageThree.elapsed}ms tookMs=${pageOne.body.tookMs}/${pageTwo.body.tookMs}/${pageThree.body.tookMs}`);
    const wrongQueryCursor = await fetch(`${base}/pages/_search?__mirador=search&q=other-needle&cursor=${encodeURIComponent(pageOne.body.nextCursor)}`);
    check('cursor bound to its query (400 invalid_cursor)', wrongQueryCursor.status === 400 && (await wrongQueryCursor.json()).error === 'invalid_cursor', `HTTP ${wrongQueryCursor.status}`);

    // 3) Empty query is rejected as JSON 400 without scanning.
    const empty = await fetch(`${base}/small/_search?__mirador=search&q=%20%20`);
    const emptyBody = await empty.json();
    check('empty query JSON 400', empty.status === 400 && emptyBody.error === 'empty_query', `HTTP ${empty.status} body=${JSON.stringify(emptyBody)}`);

    console.log(`\nsummary: complete cold=${cold.elapsed}ms warm=${warm.elapsed}ms tookMs=${warm.body.tookMs} scanned=${warm.body.scannedFiles}; name=${nameHits.elapsed}ms/${nameHits.body.tookMs}ms content=${contentOnly.elapsed}ms/${contentOnly.body.tookMs}ms; budget stop=${manyRes.body.stop} scanned=${manyRes.body.scannedFiles} elapsed=${manyRes.elapsed}ms, page2 scanned=${manyPage2.body.scannedFiles} elapsed=${manyPage2.elapsed}ms; pagination all=${pageOne.body.items.length}/${pageTwo.body.items.length}/${pageThree.body.items.length} elapsed=${pageOne.elapsed}/${pageTwo.elapsed}/${pageThree.elapsed}ms; name=${namePageOne.elapsed}/${namePageTwo.elapsed}/${namePageThree.elapsed}ms; content=${contentPageOne.elapsed}/${contentPageTwo.elapsed}/${contentPageThree.elapsed}ms`);
  } finally {
    server.kill('SIGKILL');
    await sleep(200);
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
  if (failed > 0) process.exit(1);
  console.log('\nsearch performance budgets passed');
}

main().catch((error) => { console.error(error.stack || error.message); process.exit(2); });
