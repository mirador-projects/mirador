// SCH-04: counts, truncation, empty states and no-JS search pages.
import { withServer } from '../../support/harness.mjs';
import { search, fetchText, pageForm, hrefQuery, makeTempRoot } from './_query-helpers.mjs';

export async function run(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, noSettings: true, unitName: 'search-04-counts' }, async (server) => {
    // ---------- exact counts and grouping ----------
    const page = await search(server, { q: 'countneedle' });
    t.eq('SCH-04 exact totals count files, folders and results separately', JSON.stringify(page.meta.labels) === JSON.stringify(['3 个文件', '1 个文件夹', '7 条结果']) && page.meta.exact === '1', true, JSON.stringify(page.meta));
    t.eq('SCH-04 exact page has only state=exact (no more/truncated/from-cursor)', JSON.stringify(page.body) === JSON.stringify({ 'data-search-state': 'exact' }) && !page.html.includes('已显示') && !page.html.includes('data-search-more') && !page.html.includes('data-search-truncated') && !page.html.includes('data-search-from-cursor'), true, JSON.stringify(page.body));
    t.eq('SCH-04 group counts: folder=1, doc name+2 content=3, text name+content=2', JSON.stringify(page.groups.map((group) => [group.name, group.kind, group.match, group.hitsCount, group.count])) === JSON.stringify([
      ['countneedle-folder/', 'folder', 'folder', 1, '1 条结果'],
      ['countneedle-body.md', 'doc', 'name', 3, '3 条结果'],
      ['countneedle-name.md', 'doc', 'name', 1, '1 条结果'],
      ['countneedle-other.txt', 'text', 'name', 2, '2 条结果'],
    ]), true, JSON.stringify(page.groups.map((group) => [group.name, group.kind, group.match, group.hitsCount, group.count])));

    const folder = await search(server, { q: 'countneedle-folder' });
    t.eq('SCH-04 folder-only result counts one folder and one result with no hit rows', folder.meta.labels.join('|') === '0 个文件|1 个文件夹|1 条结果' && folder.groups.length === 1 && folder.groups[0].kind === 'folder' && folder.groups[0].hits.length === 0 && folder.groups[0].href === '/countneedle-folder/', true);

    const none = await search(server, { q: 'zzz' });
    t.eq('SCH-04 final no-result page is exact with the final empty copy', none.groups.length === 0 && none.meta.labels.join('|') === '0 个文件|0 条结果' && none.meta.exact === '1' && none.empty === '没有找到相关内容。请换一个更短的关键词。' && none.more === null, true);
    const noResultsPartial = await search(server, { q: 'zzz', cursor: '10000000' });
    t.eq('SCH-04 empty cursor page shows only shown counts and final empty copy', noResultsPartial.meta.labels.join('|') === '已显示 0 个文件|已显示 0 条结果' && noResultsPartial.meta.exact === '0' && noResultsPartial.body['data-search-from-cursor'] === '1' && noResultsPartial.empty === '没有找到相关内容。请换一个更短的关键词。' && !noResultsPartial.html.includes('这一轮搜索了'), true);

    for (const [label, query] of [['absent', undefined], ['empty', ''], ['spaces', '  ']]) {
      const url = query === undefined ? `${server.url}/search?__mirador=search` : `${server.url}/search?__mirador=search&q=${encodeURIComponent(query)}`;
      const raw = await fetchText(url);
      t.eq(`SCH-04 empty query (${label}) has no meta/state markers`, !raw.text.includes('class="page-meta"') && !raw.text.includes('data-search-state') && raw.text.includes('在上方输入关键词开始搜索。') && raw.text.includes('<h1>搜索</h1>'), true);
    }

    // ---------- per-file truncation ----------
    const truncated = await search(server, { q: 'truncneedle' });
    t.eq('SCH-04 per-file cap reports partial counts and 5+/6+ without continuation', JSON.stringify(truncated.names) === JSON.stringify(['truncneedle-name.md', 'manyhits.md']) && truncated.meta.labels.join('|') === '已显示 2 个文件|已显示 11 条结果' && truncated.meta.exact === '0' && truncated.body['data-search-state'] === 'partial' && truncated.body['data-search-truncated'] === '1' && truncated.body['data-search-more'] === undefined && truncated.more === null, true, JSON.stringify({ names: truncated.names, meta: truncated.meta, body: truncated.body }));
    t.eq('SCH-04 per-file capped groups carry data-truncated and plus counts', truncated.groups[0].truncated && truncated.groups[0].count === '6+ 条结果' && truncated.groups[0].hitsCount === 6 && truncated.groups[1].truncated && truncated.groups[1].count === '5+ 条结果' && truncated.groups[1].hitsCount === 5, true, JSON.stringify(truncated.groups.map((group) => [group.name, group.hitsCount, group.count, group.truncated])));
    t.eq('SCH-04 truncated files still show five hit rows each', truncated.groups[0].hits.length === 5 && truncated.groups[1].hits.length === 5 && truncated.groups[0].hits.map((hit) => hit.href).join('|') === '/truncneedle-name.md#L1|/truncneedle-name.md#L2|/truncneedle-name.md#L3|/truncneedle-name.md#L4|/truncneedle-name.md#L5', true);

    // ---------- HTML escaping / special characters ----------
    const special = await search(server, { q: 'special' });
    t.eq('SCH-04 special filename query is escaped in name, href and aria', special.groups.length === 1 && special.groups[0].href === '/A&B%20%23tag.md' && special.groups[0].aria === '打开 A&B #tag.md' && special.html.includes('href="/A&amp;B%20%23tag.md"') && special.html.includes('aria-label="打开 A&amp;B #tag.md 第 1 行"'), true, JSON.stringify({ href: special.groups[0]?.href, aria: special.groups[0]?.aria }));
    t.eq('SCH-04 special snippet markup is escaped and decodes to raw text', special.groups[0].hits[0].snippet === 'needle special & <tag>' && special.html.includes('needle special &amp; &lt;tag&gt;'), true, special.groups[0].hits[0].snippet);
    const ampName = await search(server, { q: 'a&b' });
    t.eq('SCH-04 query ampersand matches the special basename', ampName.names.join('|') === 'A&B #tag.md' && ampName.groups[0].match === 'name', true);
    const hostile = await search(server, { q: '" <b>&\'' });
    t.eq('SCH-04 hostile query chars are escaped in h1/input/title and produce no markup injection', hostile.html.includes('<h1>搜索 “&quot; &lt;b&gt;&amp;&#39;”</h1>') && hostile.html.includes('value="&quot; &lt;b&gt;&amp;&#39;"') && hostile.html.includes('<title>搜索 &quot; &lt;b&gt;&amp;&#39; · mirador</title>') && !hostile.html.includes('<b>'), true);
    // The server never pre-highlights or embeds a loading overlay.
    t.eq('SCH-04 server HTML has no server-side mark or loading overlay', !page.html.includes('<mark') && !page.html.includes('loading-overlay'), true);
  });

  // ---------- initial empty batch with more, and walking to the final empty page ----------
  await withServer({ root, noSettings: true, unitName: 'search-04-empty', extraArgs: ['--search-scan-files', '1', '--search-max-groups', '100', '--search-max-hits', '100', '--search-scan-time-ms', '60000'] }, async (server) => {
    const first = await search(server, { q: 'truncneedle' });
    t.eq('SCH-04 empty first batch explains how many files were scanned and offers more', first.groups.length === 0 && first.meta.labels.join('|') === '已显示 0 个文件|已显示 0 条结果' && first.empty === '这一轮搜索了 1 个文件，暂未找到。请换一个更短的关键词。' && first.more?.note === '这一轮搜索了 1 个文件，还有更多文件未搜索。' && first.more?.href === '/search?__mirador=search&q=truncneedle&cursor=10000002', true, JSON.stringify({ meta: first.meta, empty: first.empty, more: first.more }));
    t.eq('SCH-04 empty partial page state/more attributes', first.meta.exact === '0' && first.body['data-search-state'] === 'partial' && first.body['data-search-more'] === '1' && first.body['data-search-from-cursor'] === undefined, true);

    let page = await search(server, { q: 'nonexistentword' });
    let steps = 0;
    while (page.more) {
      page = await search(server, { q: 'nonexistentword', cursor: hrefQuery(page.more.href).cursor });
      steps += 1;
      if (steps > 20) break;
    }
    t.eq('SCH-04 walking cursor pages ends on the final empty copy', steps === 6 && page.groups.length === 0 && page.meta.labels.join('|') === '已显示 0 个文件|已显示 0 条结果' && page.empty === '没有找到相关内容。请换一个更短的关键词。' && page.body['data-search-from-cursor'] === '1' && page.more === null && !page.html.includes('这一轮搜索了'), true, `steps=${steps} ${JSON.stringify({ meta: page.meta, empty: page.empty })}`);
  });

  // ---------- continue-search layout (desktop + mobile) ----------
  await withServer({ root, noSettings: true, unitName: 'search-04-layout', extraArgs: ['--search-max-groups', '1', '--search-scan-time-ms', '60000'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1280, 900);
      await page.goto(`${server.url}/search?__mirador=search&q=countneedle`);
      t.eq('SCH-04 layout page shows continue area after one group', await page.waitFor(`document.querySelector('.search-more-wrap') !== null && document.querySelectorAll('.result-group').length === 1`, 4000), true);
      const desktop = await page.evaluate(`(() => {
        const wrap = document.querySelector('.search-more-wrap');
        const note = wrap.querySelector('.search-note');
        const button = wrap.querySelector('a.search-more');
        const wr = wrap.getBoundingClientRect();
        const nr = note.getBoundingClientRect();
        const br = button.getBoundingClientRect();
        const style = getComputedStyle(wrap);
        return {
          direction: style.flexDirection, align: style.alignItems, textAlign: style.textAlign,
          noteAbove: nr.bottom <= br.top + 1,
          noteCenter: Math.abs((nr.left + nr.right) / 2 - (wr.left + wr.right) / 2),
          buttonCenter: Math.abs((br.left + br.right) / 2 - (wr.left + wr.right) / 2),
          note: note.textContent, label: button.textContent.trim(), href: button.getAttribute('href'),
          overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          meta: [...document.querySelectorAll('.search-head .page-meta .badge-label')].map((item) => item.textContent),
        };
      })()`);
      t.eq('SCH-04 desktop continue area stacks note above a centered button', desktop.direction === 'column' && desktop.align === 'center' && desktop.textAlign === 'center' && desktop.noteAbove && desktop.noteCenter <= 2 && desktop.buttonCenter <= 2, true, JSON.stringify(desktop));
      t.eq('SCH-04 continue note reports the scanned count and accurate copy', desktop.note === '这一轮搜索了 2 个文件，还有更多文件未搜索。' && !desktop.note.includes('已扫描前'), true, desktop.note);
      t.eq('SCH-04 continue button is a cursor link with marker and q', desktop.label === '继续搜索' && desktop.href.includes('__mirador=search') && desktop.href.includes('q=countneedle') && desktop.href.includes('cursor='), true, desktop.href);
      t.eq('SCH-04 desktop continue page does not overflow horizontally', desktop.overflow === true, true);
      t.eq('SCH-04 partial page meta shows 已显示 counts', desktop.meta.join('|') === '已显示 1 个文件|已显示 3 条结果', true, JSON.stringify(desktop.meta));

      await page.setViewport(390, 844);
      await page.goto(`${server.url}/search?__mirador=search&q=countneedle`);
      await page.waitFor(`document.querySelector('.search-more-wrap') !== null`, 4000);
      const mobile = await page.evaluate(`(() => {
        const head = document.querySelector('.search-head h1').getBoundingClientRect();
        const form = document.querySelector('.search-page-form').getBoundingClientRect();
        const inner = document.querySelector('.search-head .head-inner');
        const wrap = document.querySelector('.search-more-wrap');
        const note = wrap.querySelector('.search-note').getBoundingClientRect();
        const button = wrap.querySelector('a.search-more').getBoundingClientRect();
        const label = wrap.querySelector('a.search-more span:last-child');
        const wr = wrap.getBoundingClientRect();
        const meta = document.querySelector('.search-head .page-meta');
        return {
          overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          align: getComputedStyle(inner).alignItems,
          leftDelta: Math.abs(head.left - form.left), headWidth: head.width,
          stacked: note.bottom <= button.top + 1,
          noteCenter: Math.abs((note.left + note.right) / 2 - (wr.left + wr.right) / 2),
          buttonCenter: Math.abs((button.left + button.right) / 2 - (wr.left + wr.right) / 2),
          label: label?.textContent, labelDisplay: label ? getComputedStyle(label).display : '',
          metaOverflow: meta.scrollWidth <= meta.clientWidth + 1,
        };
      })()`);
      t.eq('SCH-04 mobile search header stays left aligned without overflow', mobile.overflow && mobile.align === 'stretch' && mobile.leftDelta <= 1 && mobile.headWidth > 250, true, JSON.stringify(mobile));
      t.eq('SCH-04 mobile continue area stays stacked, centered and overflow-free', mobile.stacked && mobile.noteCenter <= 2 && mobile.buttonCenter <= 2 && mobile.overflow && mobile.metaOverflow, true, JSON.stringify(mobile));
      t.eq('SCH-04 mobile continue button keeps its visible label', mobile.label === '继续搜索' && mobile.labelDisplay !== 'none', true, JSON.stringify(mobile));
    });
  });

  // ---------- JS append: empty state removal, count recompute, exact recovery, URL/refresh ----------
  const recoveryRoot = await makeTempRoot('sch04-recovery', {
    'a.md': 'nothing\n',
    'b.md': 'nothing\n',
    'c.md': 'nothing\n',
    'd.md': 'scanneedle d\n',
    'e.md': 'scanneedle e\n',
  });
  try {
    await withServer({ root: recoveryRoot.root, noSettings: true, unitName: 'search-04-recovery', extraArgs: ['--search-scan-files', '3', '--search-scan-time-ms', '60000'] }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.setViewport(1280, 900);
        await page.goto(`${server.url}/search?__mirador=search&q=scanneedle`);
        await page.waitFor(`document.querySelector('.search-more-wrap') !== null`, 4000);
        const before = await page.evaluate(`({
          groups: document.querySelectorAll('.result-group').length,
          empty: document.querySelector('.empty-state')?.textContent.trim() || null,
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          url: location.href,
        })`);
        t.eq('SCH-04 JS first batch starts empty with more', before.groups === 0 && before.empty === '这一轮搜索了 3 个文件，暂未找到。请换一个更短的关键词。' && before.labels.join('|') === '已显示 0 个文件|已显示 0 条结果' && before.exact === '0' && before.state === 'partial', true, JSON.stringify(before));
        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 JS continue appends the remaining groups and removes the empty state', await page.waitFor(`document.querySelectorAll('.result-group').length === 2 && !document.querySelector('.search-more-wrap') && document.querySelector('.empty-state') === null`, 6000), true);
        const after = await page.evaluate(`({
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          moreAttr: document.querySelector('.page-body')?.getAttribute('data-search-more'),
          names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent),
          url: location.href, search: location.search,
        })`);
        t.eq('SCH-04 JS append recomputes counts and promotes totals to exact', after.labels.join('|') === '2 个文件|2 条结果' && after.exact === '1' && after.state === 'exact' && JSON.stringify(after.names) === JSON.stringify(['d.md', 'e.md']), true, JSON.stringify(after));
        t.eq('SCH-04 JS append never updates the URL', after.url === before.url && after.search === '?__mirador=search&q=scanneedle', true, after.url);
        // Observed boundary: the server-set data-search-more attribute is not
        // removed by JS after the last batch.
        t.eq('SCH-04 JS append leaves the stale body data-search-more attribute', after.moreAttr === '1', true, String(after.moreAttr));
        await page.reload();
        await page.waitFor(`document.querySelector('.page-meta') !== null`, 4000);
        const reloaded = await page.evaluate(`({
          groups: document.querySelectorAll('.result-group').length,
          empty: document.querySelector('.empty-state')?.textContent.trim() || null,
          more: document.querySelector('.search-more-wrap') !== null,
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
        })`);
        t.eq('SCH-04 refreshing after append returns to the first batch', reloaded.groups === 0 && reloaded.more === true && reloaded.empty === '这一轮搜索了 3 个文件，暂未找到。请换一个更短的关键词。' && reloaded.labels.join('|') === '已显示 0 个文件|已显示 0 条结果', true, JSON.stringify(reloaded));
      });
    });
  } finally {
    await recoveryRoot.cleanup();
  }

  // ---------- JS append: an empty later batch replaces the empty state ----------
  const emptyReplaceRoot = await makeTempRoot('sch04-empty-replace', {
    'a.md': 'nothing\n',
    'b.md': 'nothing\n',
    'c.md': 'nothing\n',
    'd.md': 'nothing\n',
  });
  try {
    await withServer({ root: emptyReplaceRoot.root, noSettings: true, unitName: 'search-04-empty-replace', extraArgs: ['--search-scan-files', '2', '--search-scan-time-ms', '60000'] }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.setViewport(1280, 900);
        await page.goto(`${server.url}/search?__mirador=search&q=nowhere`);
        await page.waitFor(`document.querySelector('.search-more-wrap') !== null`, 4000);
        const before = await page.evaluate(`({ empty: document.querySelector('.empty-state')?.textContent.trim() || '', href: document.querySelector('a.search-more')?.getAttribute('href') })`);
        t.eq('SCH-04 empty-replace first batch shows the per-batch empty copy', before.empty.includes('这一轮搜索了 2 个文件，暂未找到。请换一个更短的关键词。') && before.href === '/search?__mirador=search&q=nowhere&cursor=10000003', true, JSON.stringify(before));
        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 empty later batch removes the continue area', await page.waitFor(`!document.querySelector('.search-more-wrap') && document.querySelector('.empty-state') !== null`, 6000), true);
        const after = await page.evaluate(`({
          empty: document.querySelector('.empty-state')?.textContent.trim() || '',
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          moreAttr: document.querySelector('.page-body')?.getAttribute('data-search-more'),
          url: location.search,
        })`);
        t.eq('SCH-04 empty later batch replaces the empty copy and restores exact zero totals', after.empty === '没有找到相关内容。请换一个更短的关键词。' && after.labels.join('|') === '0 个文件|0 条结果' && after.exact === '1' && after.state === 'exact', true, JSON.stringify(after));
        t.eq('SCH-04 empty replace keeps URL and stale more attribute', after.url === '?__mirador=search&q=nowhere' && after.moreAttr === '1', true, JSON.stringify({ url: after.url, moreAttr: after.moreAttr }));
      });
    });
  } finally {
    await emptyReplaceRoot.cleanup();
  }

  // ---------- JS append: truncation from a later batch is retained ----------
  const truncRoot = await makeTempRoot('sch04-trunc', {
    'a.md': 'nothing\n',
    'b.md': 'nothing\n',
    'c.md': 'trunktoken 1\ntrunktoken 2\ntrunktoken 3\n',
    'd.md': 'trunktoken 4\n',
  });
  try {
    await withServer({ root: truncRoot.root, noSettings: true, unitName: 'search-04-trunc', extraArgs: ['--search-scan-files', '2', '--search-hits-per-file', '2', '--search-scan-time-ms', '60000'] }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.setViewport(1280, 900);
        await page.goto(`${server.url}/search?__mirador=search&q=trunktoken`);
        await page.waitFor(`document.querySelector('.search-more-wrap') !== null`, 4000);
        t.eq('SCH-04 truncation scenario first batch is empty with more', await page.evaluate(`document.querySelector('.empty-state')?.textContent.includes('这一轮搜索了 2 个文件，暂未找到') === true`), true);
        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 later batch appends truncated groups and removes empty state', await page.waitFor(`document.querySelectorAll('.result-group').length === 2 && !document.querySelector('.search-more-wrap') && document.querySelector('.empty-state') === null`, 6000), true);
        const state = await page.evaluate(`({
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          bodyTruncated: document.querySelector('.page-body')?.getAttribute('data-search-truncated'),
          groups: [...document.querySelectorAll('.result-group')].map((group) => ({
            name: group.querySelector('.result-name')?.textContent,
            hits: group.dataset.hits, truncated: group.dataset.truncated,
            count: group.querySelector('.badge:last-child')?.textContent,
          })),
          url: location.search,
        })`);
        t.eq('SCH-04 later-batch truncation keeps partial counts/state across append', state.labels.join('|') === '已显示 2 个文件|已显示 3 条结果' && state.exact === '0' && state.state === 'partial', true, JSON.stringify(state));
        t.eq('SCH-04 truncated group keeps its data-truncated and plus label after import', JSON.stringify(state.groups) === JSON.stringify([
          { name: 'c.md', hits: '2', truncated: '1', count: '2+ 条结果' },
          { name: 'd.md', hits: '1', truncated: undefined, count: '1 条结果' },
        ]), true, JSON.stringify(state.groups));
        // Observed boundary: JS does not copy data-search-truncated onto the
        // body, but state/exact/meta still reflect the retained truncation.
        t.eq('SCH-04 JS append retains truncation in state/counts, not in the body attribute', state.bodyTruncated === null, true, String(state.bodyTruncated));
        t.eq('SCH-04 later-batch append never updates the URL', state.url === '?__mirador=search&q=trunktoken', true, state.url);
      });
    });
  } finally {
    await truncRoot.cleanup();
  }

  // ---------- JS append from a cursor page keeps exact=0 ----------
  const cursorRoot = await makeTempRoot('sch04-cursor', Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`page-${index}.md`, `cursorpage ${index}\n`])));
  try {
    await withServer({ root: cursorRoot.root, noSettings: true, unitName: 'search-04-cursor', extraArgs: ['--search-scan-files', '2', '--search-scan-time-ms', '60000'] }, async (server) => {
      const first = await search(server, { q: 'cursorpage' });
      const cursorHref = first.more.href;
      await ctx.withPage(async (page) => {
        await page.setViewport(1280, 900);
        await page.goto(`${server.url}${cursorHref}`);
        await page.waitFor(`document.querySelector('.search-more-wrap') !== null`, 4000);
        const cursorPage = await page.evaluate(`({
          names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent),
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          fromCursor: document.querySelector('.page-body')?.getAttribute('data-search-from-cursor'),
          state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          url: location.search,
        })`);
        t.eq('SCH-04 opening a cursor URL starts from-cursor partial', JSON.stringify(cursorPage.names) === JSON.stringify(['page-2.md', 'page-3.md']) && cursorPage.labels.join('|') === '已显示 2 个文件|已显示 2 条结果' && cursorPage.exact === '0' && cursorPage.fromCursor === '1' && cursorPage.state === 'partial', true, JSON.stringify(cursorPage));
        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 from-cursor append reaches the last group', await page.waitFor(`document.querySelectorAll('.result-group').length === 3 && !document.querySelector('.search-more-wrap')`, 6000), true);
        const after = await page.evaluate(`({
          names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent),
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          fromCursor: document.querySelector('.page-body')?.getAttribute('data-search-from-cursor'),
          state: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          moreAttr: document.querySelector('.page-body')?.getAttribute('data-search-more'),
          url: location.search,
        })`);
        t.eq('SCH-04 from-cursor append never promotes counts to exact', JSON.stringify(after.names) === JSON.stringify(['page-2.md', 'page-3.md', 'page-4.md']) && after.labels.join('|') === '已显示 3 个文件|已显示 3 条结果' && after.exact === '0' && after.state === 'partial' && after.fromCursor === '1', true, JSON.stringify(after));
        t.eq('SCH-04 from-cursor append keeps the cursor URL and stale more attribute', after.url === cursorPage.url && after.moreAttr === '1', true, JSON.stringify({ url: after.url, moreAttr: after.moreAttr }));
      });
    });
  } finally {
    await cursorRoot.cleanup();
  }

  // ---------- JS append across three pages on 12 files (counts recompute on every batch) ----------
  const manyRoot = await makeTempRoot('sch04-many', Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`nojs-${String(index).padStart(2, '0')}.md`, `nojsneedle ${index}\n`])));
  try {
    await withServer({ root: manyRoot.root, noSettings: true, unitName: 'search-04-many', extraArgs: ['--search-max-groups', '5', '--search-scan-time-ms', '60000'] }, async (server) => {
      await ctx.withPage(async (page) => {
        await page.setViewport(1280, 900);
        await page.goto(`${server.url}/search?__mirador=search&q=nojsneedle`);
        await page.waitFor(`document.querySelector('.search-more-wrap') !== null`, 4000);
        const first = await page.evaluate(`({ groups: document.querySelectorAll('.result-group').length, labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent), href: document.querySelector('a.search-more')?.getAttribute('href') })`);
        t.eq('SCH-04 12-file page 1 shows 5 groups and a cursor link', first.groups === 5 && first.labels.join('|') === '已显示 5 个文件|已显示 5 条结果' && first.href === '/search?__mirador=search&q=nojsneedle&cursor=10000006', true, JSON.stringify(first));
        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 12-file first append reaches 10 groups with a fresh cursor link', await page.waitFor(`document.querySelectorAll('.result-group').length === 10 && document.querySelector('.search-more-wrap') !== null && document.querySelector('a.search-more').getAttribute('href') === '/search?__mirador=search&q=nojsneedle&cursor=10000011'`, 6000), true);
        const mid = await page.evaluate(`({ labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent), exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'), state: document.querySelector('.page-body')?.getAttribute('data-search-state') })`);
        t.eq('SCH-04 mid append keeps partial counts until the scan completes', mid.labels.join('|') === '已显示 10 个文件|已显示 10 条结果' && mid.exact === '0' && mid.state === 'partial', true, JSON.stringify(mid));
        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 final append reaches 12 groups and removes the continue area', await page.waitFor(`document.querySelectorAll('.result-group').length === 12 && !document.querySelector('.search-more-wrap')`, 6000), true);
        const done = await page.evaluate(`({ labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent), exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'), state: document.querySelector('.page-body')?.getAttribute('data-search-state'), names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent), marks: document.querySelectorAll('mark').length })`);
        t.eq('SCH-04 final append recomputes exact totals and state', done.labels.join('|') === '12 个文件|12 条结果' && done.exact === '1' && done.state === 'exact' && done.names.length === 12 && done.marks >= 12, true, JSON.stringify(done));
      });

      // ---------- no-JS: full HTML per page, native cursor links, no append/highlight ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1280, 900);
        await page.send('Emulation.setScriptExecutionDisabled', { value: true });
        await page.goto(`${server.url}/search?__mirador=search&q=nojsneedle`);
        const first = await page.evaluate(`({
          groups: document.querySelectorAll('.result-group').length,
          names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent),
          marks: document.querySelectorAll('mark').length,
          overlay: document.querySelector('.loading-overlay') !== null,
          nojs: document.documentElement.classList.contains('no-js'),
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          bodyState: document.querySelector('.page-body')?.getAttribute('data-search-state'),
          href: document.querySelector('a.search-more')?.getAttribute('href'),
          pageMarker: document.querySelector('.search-page-form input[name="__mirador"]')?.value,
          topMarker: document.querySelector('#search-form input[name="__mirador"]')?.value,
          complete: document.documentElement.outerHTML.endsWith('</html>'),
        })`);
        t.eq('SCH-04 no-JS first page is complete HTML with cursor link and markers', first.groups === 5 && first.complete && first.nojs && first.href === '/search?__mirador=search&q=nojsneedle&cursor=10000006' && first.pageMarker === 'search' && first.topMarker === 'search', true, JSON.stringify(first));
        t.eq('SCH-04 no-JS first page has no highlight marks, no overlay not exact', first.marks === 0 && first.overlay === false && first.exact === '0' && first.bodyState === 'partial' && first.labels.join('|') === '已显示 5 个文件|已显示 5 条结果', true, JSON.stringify(first));

        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 no-JS next link loads the second batch as a full page', await page.waitFor(`location.search.includes('cursor=10000006') && document.readyState === 'complete' && document.querySelectorAll('.result-group').length === 5 && document.querySelector('.result-name')?.textContent === 'nojs-05.md'`, 6000), true);
        const second = await page.evaluate(`({
          names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent),
          marks: document.querySelectorAll('mark').length,
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          fromCursor: document.querySelector('.page-body')?.getAttribute('data-search-from-cursor'),
          href: document.querySelector('a.search-more')?.getAttribute('href'),
          formMarker: document.querySelector('.search-page-form input[name="__mirador"]')?.value,
        })`);
        t.eq('SCH-04 no-JS second page shows only its own batch and from-cursor counts', JSON.stringify(second.names) === JSON.stringify(['nojs-05.md', 'nojs-06.md', 'nojs-07.md', 'nojs-08.md', 'nojs-09.md']) && second.labels.join('|') === '已显示 5 个文件|已显示 5 条结果' && second.exact === '0' && second.fromCursor === '1' && second.marks === 0 && second.href === '/search?__mirador=search&q=nojsneedle&cursor=10000011' && second.formMarker === 'search', true, JSON.stringify(second));

        await page.evaluate(`document.querySelector('a.search-more').click()`);
        t.eq('SCH-04 no-JS final cursor link loads the last batch', await page.waitFor(`location.search.includes('cursor=10000011') && document.readyState === 'complete' && document.querySelectorAll('.result-group').length === 2`, 6000), true);
        const last = await page.evaluate(`({
          names: [...document.querySelectorAll('.result-name')].map((el) => el.textContent),
          marks: document.querySelectorAll('mark').length,
          labels: [...document.querySelectorAll('.badge-label')].map((el) => el.textContent),
          exact: document.querySelector('.page-meta')?.getAttribute('data-search-exact'),
          fromCursor: document.querySelector('.page-body')?.getAttribute('data-search-from-cursor'),
          more: document.querySelector('.search-more-wrap') !== null,
          pageMarker: document.querySelector('.search-page-form input[name="__mirador"]')?.value,
        })`);
        t.eq('SCH-04 no-JS last page reports only its two results and no more link', JSON.stringify(last.names) === JSON.stringify(['nojs-10.md', 'nojs-11.md']) && last.labels.join('|') === '已显示 2 个文件|已显示 2 条结果' && last.exact === '0' && last.fromCursor === '1' && last.marks === 0 && last.more === false && last.pageMarker === 'search', true, JSON.stringify(last));
      });
    });
  } finally {
    await manyRoot.cleanup();
  }

  // ---------- --no-search: 404 route and no search entry on pages ----------
  await withServer({ root, noSettings: true, unitName: 'search-04-nosearch', extraArgs: ['--no-search'] }, async (server) => {
    const blocked = await fetchText(`${server.url}/search?__mirador=search&q=countneedle`, { redirect: 'manual' });
    t.eq('SCH-04 --no-search returns 404 with the shared error page', blocked.status === 404 && blocked.text.includes('data-error-page="1"') && blocked.text.includes('搜索功能未开启') && !blocked.text.includes('search-page-form'), true);
    for (const uri of ['/', '/countneedle-folder/', '/countneedle-body.md', '/missing-page']) {
      const page = await fetchText(`${server.url}${uri}`);
      t.eq(`SCH-04 --no-search page ${uri} omits search entry points`, !page.text.includes('search-wrap') && !page.text.includes('search-open') && !page.text.includes('search-pop') && !page.text.includes('id="search-form"') && !page.text.includes('class="search-page-form"'), true);
      const islands = /data-islands="([^"]*)"/.exec(page.text)?.[1] || '';
      t.eq(`SCH-04 --no-search page ${uri} omits the search island`, !islands.split(' ').includes('search'), true, islands);
    }
    const page = await fetchText(`${server.url}/missing-page`);
    t.eq('SCH-04 error pages use the shared error panel and have no search form', page.status === 404 && page.text.includes('data-error-page="1"'), true);
  });
}
