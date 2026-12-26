// SCH-03: batched scanning, cursor, limits and continued search.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, withServer } from '../../support/harness.mjs';
import { hrefQuery, makeTempRoot, search } from './_query-helpers.mjs';

function signature(page) {
  return {
    names: page.names,
    labels: page.meta?.labels || [],
    exact: page.meta?.exact ?? null,
    more: page.more ? page.more.href : null,
    note: page.more ? page.more.note : null,
  };
}

export async function run(t, ctx) {
  const root = ctx.fixtureRoot;

  // ---------- CLI validation of --search-* bounds ----------
  const invalidConfig = await mkdtemp(join(tmpdir(), 'mirador-sch03-invalid-'));
  try {
    for (const [args, message] of [
      [['--search-scan-files', '0'], '搜索单批最多扫描文件数必须大于 0'],
      [['--search-scan-time-ms', '0'], '搜索单批扫描时间上限必须大于 0'],
      [['--search-max-groups', '0'], '搜索结果最多组数必须大于 0'],
      [['--search-max-hits', '0'], '搜索结果最多条数必须大于 0'],
      [['--search-hits-per-file', '0'], '搜索单文件最多条数必须大于 0'],
      [['--search-scan-files', '10000001'], '搜索单批最多扫描文件数不能超过 10000000'],
      [['--search-max-groups', '10001'], '搜索结果最多组数不能超过 10000'],
      [['--search-max-hits', '100001'], '搜索结果最多条数不能超过 100000'],
      [['--search-hits-per-file', '10001'], '搜索单文件最多条数不能超过 10000'],
    ]) {
      const result = spawnSync(ctx.binary, ['run', 'invalid', '--root', root, '--port', '0', ...args], {
        encoding: 'utf8',
        timeout: 10000,
        env: { ...process.env, MIRADOR_CONFIG_DIR: invalidConfig },
      });
      const output = `${result.stderr || ''}${result.stdout || ''}`;
      t.eq(`SCH-03 CLI rejects ${args.join(' ')}`, result.status !== 0 && output.includes(message), true, `${result.status} ${output.slice(0, 200)}`);
    }
  } finally {
    await rm(invalidConfig, { recursive: true, force: true });
  }

  // ---------- scan_files batches, cursor encoding and idempotency ----------
  await withServer({ root, noSettings: true, unitName: 'search-03-scan', extraArgs: ['--search-scan-files', '2', '--search-max-groups', '100', '--search-max-hits', '100', '--search-scan-time-ms', '60000'] }, async (server) => {
    const first = await search(server, { q: 'needle' });
    t.eq('SCH-03 scan-files=2 first batch stops after two scanned files', JSON.stringify(first.names) === JSON.stringify(['doc.md']) && first.meta.labels.join('|') === '已显示 1 个文件|已显示 1 条结果', true, JSON.stringify(first.names));
    t.eq('SCH-03 first partial page sets exact=0, state=partial and more attr', first.meta.exact === '0' && first.body['data-search-state'] === 'partial' && first.body['data-search-more'] === '1' && first.body['data-search-from-cursor'] === undefined, true, JSON.stringify(first.body));
    t.eq('SCH-03 cursor encodes walk index (root + entries), not the file counter', first.more?.href === '/search?__mirador=search&q=needle&cursor=10000003', true, first.more?.href);
    t.eq('SCH-03 continue note reports scanned files', first.more?.note === '这一轮搜索了 2 个文件，还有更多文件未搜索。', true, first.more?.note);
    const second = await search(server, { q: 'needle', cursor: '10000003' });
    t.eq('SCH-03 second batch resumes at the next entry and keeps sorting', JSON.stringify(second.names) === JSON.stringify(['needle-notes.md', 'nested/child.md']), true, JSON.stringify(second.names));
    t.eq('SCH-03 cursor page is from-cursor with partial counts', second.meta.exact === '0' && second.body['data-search-from-cursor'] === '1' && second.meta.labels.join('|') === '已显示 2 个文件|已显示 2 条结果', true);
    t.eq('SCH-03 next cursor advances by the walked entries', second.more?.href === '/search?__mirador=search&q=needle&cursor=10000006', true, second.more?.href);
    const last = await search(server, { q: 'needle', cursor: '10000006' });
    t.eq('SCH-03 final cursor page is an empty from-cursor state without more', last.groups.length === 0 && last.more === null && last.body['data-search-from-cursor'] === '1' && last.empty === '没有找到相关内容。请换一个更短的关键词。', true, JSON.stringify(last));
    t.eq('SCH-03 union across batches has no duplicates or gaps', JSON.stringify([...first.names, ...second.names]) === JSON.stringify(['doc.md', 'needle-notes.md', 'nested/child.md']), true);
    const firstAgain = await search(server, { q: 'needle' });
    const secondAgain = await search(server, { q: 'needle', cursor: '10000003' });
    t.eq('SCH-03 first and cursor pages are idempotent', JSON.stringify(signature(firstAgain)) === JSON.stringify(signature(first)) && JSON.stringify(signature(secondAgain)) === JSON.stringify(signature(second)), true);
  });

  // ---------- max_groups, max_hits and hits_per_file ----------
  await withServer({ root, noSettings: true, unitName: 'search-03-groups', extraArgs: ['--search-max-groups', '2', '--search-scan-time-ms', '60000'] }, async (server) => {
    const first = await search(server, { q: 'needle' });
    t.eq('SCH-03 max-groups=2 returns two groups and notes 3 scanned files', JSON.stringify(first.names) === JSON.stringify(['needle-notes.md', 'doc.md']) && first.more?.note === '这一轮搜索了 3 个文件，还有更多文件未搜索。' && first.more?.href === '/search?__mirador=search&q=needle&cursor=10000004', true, JSON.stringify({ names: first.names, more: first.more }));
    const second = await search(server, { q: 'needle', cursor: '10000004' });
    t.eq('SCH-03 max-groups continuation returns the remaining group', JSON.stringify(second.names) === JSON.stringify(['nested/child.md']) && second.more === null && second.meta.exact === '0', true, JSON.stringify(second.names));
  });

  await withServer({ root, noSettings: true, unitName: 'search-03-hits', extraArgs: ['--search-max-hits', '2', '--search-scan-time-ms', '60000'] }, async (server) => {
    const first = await search(server, { q: 'needle' });
    t.eq('SCH-03 max-hits counts content hits only; name hits may exceed the cap', JSON.stringify(first.names) === JSON.stringify(['needle-notes.md', 'doc.md', 'nested/child.md']) && first.meta.labels.join('|') === '已显示 3 个文件|已显示 3 条结果', true, JSON.stringify({ names: first.names, labels: first.meta.labels }));
    t.eq('SCH-03 max-hits batch records truncation and a continuation', first.body['data-search-truncated'] === '1' && first.body['data-search-more'] === '1' && first.more?.note === '这一轮搜索了 4 个文件，还有更多文件未搜索。' && first.more?.href === '/search?__mirador=search&q=needle&cursor=10000006', true, JSON.stringify(first.body));
    const second = await search(server, { q: 'needle', cursor: '10000006' });
    t.eq('SCH-03 max-hits continuation is empty and not truncated itself', second.groups.length === 0 && second.more === null && second.body['data-search-truncated'] === undefined && second.body['data-search-from-cursor'] === '1', true);
  });

  await withServer({ root, noSettings: true, unitName: 'search-03-perfile', extraArgs: ['--search-hits-per-file', '2', '--search-scan-time-ms', '60000'] }, async (server) => {
    const capped = await search(server, { q: 'perfiletoken' });
    t.eq('SCH-03 hits-per-file=2 caps the file at 2 rows with 2+ and no continuation', capped.names.join('|') === 'manyhits.md' && capped.groups[0].hitsCount === 2 && capped.groups[0].count === '2+ 条结果' && capped.groups[0].truncated && capped.more === null && capped.meta.labels.join('|') === '已显示 1 个文件|已显示 2 条结果', true, JSON.stringify(capped.groups[0]));
    t.eq('SCH-03 hits-per-file truncation is reflected in body attributes only', capped.body['data-search-truncated'] === '1' && capped.body['data-search-state'] === 'partial' && capped.meta.exact === '0', true);
    const defaultServer = await startServer({ root, noSettings: true, unitName: 'search-03-perfile-default', extraArgs: ['--search-scan-time-ms', '60000'] });
    try {
      const full = await search(defaultServer, { q: 'perfiletoken' });
      t.eq('SCH-03 default hits-per-file=5 keeps exactly five hits exact without +', full.names.join('|') === 'manyhits.md' && full.groups[0].hitsCount === 5 && full.groups[0].count === '5 条结果' && !full.groups[0].truncated && full.meta.exact === '1' && full.more === null, true, JSON.stringify(full.groups[0]));
    } finally {
      await defaultServer.stop();
    }
  });

  // Name-only matches are never charged to max_hits.
  const nameRoot = await makeTempRoot('sch03-names', Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`namehitneedle-${index}.md`, 'nothing\n'])));
  try {
    await withServer({ root: nameRoot.root, noSettings: true, unitName: 'search-03-names', extraArgs: ['--search-max-hits', '1', '--search-max-groups', '100', '--search-scan-time-ms', '60000'] }, async (server) => {
      const page = await search(server, { q: 'namehitneedle' });
      t.eq('SCH-03 name-only matches ignore max-hits and finish exact', page.groups.length === 6 && page.meta.labels.join('|') === '6 个文件|6 条结果' && page.meta.exact === '1' && page.more === null && page.body['data-search-truncated'] === undefined, true, JSON.stringify({ groups: page.groups.length, meta: page.meta }));
    });
  } finally {
    await nameRoot.cleanup();
  }

  // ---------- cursor parsing/clamping boundaries ----------
  await withServer({ root, noSettings: true, unitName: 'search-03-cursor', extraArgs: ['--search-scan-time-ms', '60000'] }, async (server) => {
    const full = await search(server, { q: 'needle' });
    for (const cursor of ['abc', '-1', '999999999999999999999999']) {
      const page = await search(server, { q: 'needle', cursor });
      t.eq(`SCH-03 unparseable cursor ${cursor} falls back to the first page`, JSON.stringify(page.names) === JSON.stringify(full.names) && page.meta.exact === '1', true, JSON.stringify(page.names));
    }
    for (const cursor of ['1', '10000000']) {
      const page = await search(server, { q: 'needle', cursor });
      t.eq(`SCH-03 cursor ${cursor} without scope starts the global walk from-cursor`, JSON.stringify(page.names) === JSON.stringify(full.names) && page.meta.exact === '0' && page.body['data-search-from-cursor'] === '1', true);
    }
    const skipDoc = await search(server, { q: 'needle', cursor: '10000002' });
    t.eq('SCH-03 cursor 10000002 skips root+doc.md and reports only shown counts', JSON.stringify(skipDoc.names) === JSON.stringify(['needle-notes.md', 'nested/child.md']) && skipDoc.meta.labels.join('|') === '已显示 2 个文件|已显示 2 条结果', true, JSON.stringify(skipDoc.names));
    for (const cursor of ['20000000', '20000001', '30000000', '19000000']) {
      const page = await search(server, { q: 'needle', cursor });
      t.eq(`SCH-03 oversized cursor ${cursor} yields an empty from-cursor page`, page.groups.length === 0 && page.more === null && page.meta.exact === '0' && page.meta.labels.join('|') === '已显示 0 个文件|已显示 0 条结果' && page.empty === '没有找到相关内容。请换一个更短的关键词。', true, JSON.stringify({ groups: page.groups.length, meta: page.meta, empty: page.empty }));
    }
    const scopedCursor = await search(server, { q: 'needle', dir: 'nested', cursor: '2' });
    t.eq('SCH-03 scoped cursor 2 skips the child and continues into phase 1', JSON.stringify(scopedCursor.names) === JSON.stringify(['needle-notes.md', 'doc.md']) && scopedCursor.body['data-search-from-cursor'] === '1', true, JSON.stringify(scopedCursor.names));
  });

  // ---------- persisted limits survive a real restart (CLI run options -> settings.toml) ----------
  const configDir = await mkdtemp(join(tmpdir(), 'mirador-sch03-config-'));
  const unitName = 'sch03-restart';
  try {
    let firstRun;
    const firstServer = await startServer({ root, configDir, unitName, extraArgs: ['--search-scan-files', '3', '--search-max-groups', '2', '--search-max-hits', '100', '--search-hits-per-file', '2', '--search-scan-time-ms', '60000'] });
    try {
      firstRun = await search(firstServer, { q: 'needle' });
      t.eq('SCH-03 CLI search limits drive the first run', JSON.stringify(firstRun.names) === JSON.stringify(['needle-notes.md', 'doc.md']) && firstRun.meta.labels.join('|') === '已显示 2 个文件|已显示 2 条结果' && firstRun.more?.note === '这一轮搜索了 3 个文件，还有更多文件未搜索。' && firstRun.more?.href === '/search?__mirador=search&q=needle&cursor=10000004', true, JSON.stringify(firstRun));
    } finally {
      await firstServer.stop();
    }
    const settingsText = await readFile(join(configDir, 'instances', unitName, 'settings.toml'), 'utf8');
    t.eq('SCH-03 run options persist to settings.toml', ['search_scan_files = 3', 'search_max_groups = 2', 'search_max_hits = 100', 'search_hits_per_file = 2', 'search_scan_time_ms = 60000'].every((line) => settingsText.includes(line)), true, settingsText);
    const secondServer = await startServer({ root, configDir, unitName });
    try {
      const secondRun = await search(secondServer, { q: 'needle' });
      t.eq('SCH-03 restart applies persisted search limits without flags', JSON.stringify(signature(secondRun)) === JSON.stringify(signature(firstRun)), true, JSON.stringify({ before: signature(firstRun), after: signature(secondRun) }));
    } finally {
      await secondServer.stop();
    }
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }

  // ---------- large generated directory: 240 files, small limits, exact batches ----------
  const bigFiles = {};
  for (let index = 0; index < 120; index += 1) bigFiles[`a-${String(index).padStart(3, '0')}.md`] = `entrytoken a-${index}\n`;
  for (let index = 0; index < 80; index += 1) bigFiles[`scope/s-${String(index).padStart(3, '0')}.md`] = `entrytoken s-${index}\n`;
  for (let index = 0; index < 40; index += 1) bigFiles[`scope/sub/ss-${String(index).padStart(3, '0')}.md`] = `entrytoken ss-${index}\n`;
  const big = await makeTempRoot('sch03-big', bigFiles);
  try {
    await withServer({ root: big.root, noSettings: true, unitName: 'search-03-big', extraArgs: ['--search-scan-files', '7', '--search-max-groups', '11', '--search-max-hits', '20', '--search-hits-per-file', '3', '--search-scan-time-ms', '60000'] }, async (server) => {
      const expectedCursors = [
        '8', '15', '22', '29', '36', '43', '50', '57', '64', '71', '78',
        '86', '93', '100', '107', '114', '121',
        '10000007', '10000014', '10000021', '10000028', '10000035', '10000042', '10000049', '10000056', '10000063', '10000070', '10000077', '10000084', '10000091', '10000098', '10000105', '10000112', '10000119',
      ];
      const collected = [];
      let page = await search(server, { q: 'entrytoken', dir: 'scope' });
      const pageSignatures = [];
      for (let index = 0; index < 40; index += 1) {
        pageSignatures.push({ names: page.names, labels: page.meta?.labels || [], exact: page.meta?.exact, body: page.body });
        collected.push(...page.names);
        if (!page.more) {
          t.eq('SCH-03 large directory terminates on the 35th page', index === 34, true, `page index ${index}`);
          break;
        }
        t.eq(`SCH-03 large batch ${index + 1} keeps 7 groups and notes 7 scanned files`, page.groups.length === 7 && page.more.note === '这一轮搜索了 7 个文件，还有更多文件未搜索。', true, JSON.stringify({ groups: page.groups.length, note: page.more.note }));
        t.eq(`SCH-03 large batch ${index + 1} cursor is exact`, hrefQuery(page.more.href).cursor === expectedCursors[index], true, `${page.more.href} vs ${expectedCursors[index]}`);
        t.eq(`SCH-03 large batch ${index + 1} is partial${index > 0 ? '/from-cursor' : ''}`, page.meta.exact === '0' && page.body['data-search-state'] === 'partial' && (index === 0 ? page.body['data-search-from-cursor'] === undefined : page.body['data-search-from-cursor'] === '1') && page.body['data-search-more'] === '1' && page.meta.labels.join('|') === '已显示 7 个文件|已显示 7 条结果', true, JSON.stringify({ meta: page.meta, body: page.body }));
        page = await search(server, { q: 'entrytoken', dir: 'scope', cursor: hrefQuery(page.more.href).cursor });
      }
      t.eq('SCH-03 large directory yields 35 pages with 34 cursor links', pageSignatures.length === 35 && expectedCursors.length === 34, true, `pages=${pageSignatures.length}`);
      t.eq('SCH-03 large page 1 starts at scope/s-000..006', JSON.stringify(pageSignatures[0].names) === JSON.stringify(['scope/s-000.md', 'scope/s-001.md', 'scope/s-002.md', 'scope/s-003.md', 'scope/s-004.md', 'scope/s-005.md', 'scope/s-006.md']), true, JSON.stringify(pageSignatures[0].names));
      t.eq('SCH-03 large page 12 crosses from s-077..079 into the sub directory', JSON.stringify(pageSignatures[11].names) === JSON.stringify(['scope/s-077.md', 'scope/s-078.md', 'scope/s-079.md', 'scope/sub/ss-000.md', 'scope/sub/ss-001.md', 'scope/sub/ss-002.md', 'scope/sub/ss-003.md']), true, JSON.stringify(pageSignatures[11].names));
      t.eq('SCH-03 large page 18 crosses phases and keeps in-scope groups first', JSON.stringify(pageSignatures[17].names) === JSON.stringify(['scope/sub/ss-039.md', 'a-000.md', 'a-001.md', 'a-002.md', 'a-003.md', 'a-004.md', 'a-005.md']), true, JSON.stringify(pageSignatures[17].names));
      t.eq('SCH-03 large page 19 resumes global files after the phase switch', JSON.stringify(pageSignatures[18].names) === JSON.stringify(['a-006.md', 'a-007.md', 'a-008.md', 'a-009.md', 'a-010.md', 'a-011.md', 'a-012.md']), true, JSON.stringify(pageSignatures[18].names));
      t.eq('SCH-03 large final page has the last 2 global files', JSON.stringify(pageSignatures[34].names) === JSON.stringify(['a-118.md', 'a-119.md']) && pageSignatures[34].labels.join('|') === '已显示 2 个文件|已显示 2 条结果' && pageSignatures[34].exact === '0', true, JSON.stringify(pageSignatures[34]));
      const expectedAll = Object.keys(bigFiles).map((name) => name).sort();
      const unique = [...new Set(collected)].sort();
      t.eq('SCH-03 large directory collects every file exactly once (no duplicates/gaps)', collected.length === 240 && unique.length === 240 && JSON.stringify(unique) === JSON.stringify(expectedAll), true, `collected=${collected.length} unique=${unique.length}`);
    });
  } finally {
    await big.cleanup();
  }
}
