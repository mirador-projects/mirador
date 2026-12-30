// BRW-03: empty directory states, filtered counts and read boundaries.
import { spawnSync } from 'node:child_process';
import { chmod, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, fetchText, freePort } from '../../support/harness.mjs';
import {
  emptySection,
  realClick,
  waitForMounted,
  seedTree,
  seedEmptyDirs,
  writeZipFile,
  encodePath,
} from './_helpers.mjs';

function attr(section, name) {
  const match = new RegExp(`${name}="([^"]*)"`).exec(section);
  return match ? match[1] : null;
}

function checkEmpty(t, label, html, expected) {
  const section = emptySection(html);
  t.eq(`BRW-03 ${label}: empty state present`, Boolean(section), true);
  const actual = {
    kind: attr(section, 'data-empty-kind'),
    state: attr(section, 'data-empty-state'),
    filtered: attr(section, 'data-empty-filtered'),
    root: attr(section, 'data-empty-root'),
  };
  t.eq(`BRW-03 ${label}: state attributes`, actual, {
    kind: expected.kind,
    state: expected.state,
    filtered: String(expected.filtered ?? 0),
    root: expected.root ? '1' : null,
  });
  for (const text of expected.texts || []) {
    t.includes(`BRW-03 ${label}: copy contains ${text}`, section, text);
  }
  t.eq(`BRW-03 ${label}: folder icon (never the error red icon)`, {
    emptyIcon: section.includes('class="empty-icon"'),
    folder: section.includes('data-icon="folder"'),
    errorIcon: section.includes('error-icon'),
    errorPage: section.includes('data-error-page'),
  }, { emptyIcon: true, folder: true, errorIcon: false, errorPage: false });
  t.eq(`BRW-03 ${label}: empty state replaces table header/list`, {
    dirHead: html.includes('class="dir-head"'),
    dirList: html.includes('class="dir-list"'),
  }, { dirHead: false, dirList: false });
  for (const [action, href] of Object.entries(expected.actions || {})) {
    const match = new RegExp(`href="${href.replaceAll('&', '&amp;')}" data-empty-action="${action}" data-loading-scene="([^"]*)"`).exec(section);
    t.eq(`BRW-03 ${label}: ${action} action`, Boolean(match), true);
    if (match) t.eq(`BRW-03 ${label}: ${action} scene`, match[1], expected.scenes?.[action] || 'generic');
  }
  if (expected.noHome) {
    t.eq(`BRW-03 ${label}: no home action`, section.includes('data-empty-action="home"'), false);
  }
  return section;
}

export async function runBrw03(t, ctx) {
  const root = ctx.fixtureRoot;
  const lockedDir = join(root, 'locked');
  const nostatsDir = join(root, 'nostats');
  const lockedRoot = join(ctx.fixtureTempDir, 'root-locked');

  await seedEmptyDirs(root, ['empty', 'parent/child-empty', '中文 目录/空']);
  await seedEmptyDirs(root, ['only-dirs/nested', 'only-dirs/nested/deeper']);
  await seedTree(root, {
    'ds-store-only/.DS_Store': 'junk\n',
    'ds-hidden/.DS_Store': 'junk\n',
    'ds-hidden/.hidden/.keep': 'hidden\n',
    'hidden-dir-only/.hidden/keep': 'hidden\n',
    'index-only/index.html': '<!doctype html><h1>INDEX</h1>\n',
    'locked/secret.md': '# secret\n',
    'nostats/a.txt': 'one\n',
    'nostats/b.txt': 'two\n',
    'arch.zip': '',
    'void.zip': '',
  });
  await writeZipFile(join(root, 'arch.zip'), [
    { name: 'empty/', dir: true },
    { name: 'nested/deep-empty/', dir: true },
    { name: 'onlyempty/', dir: true },
    { name: 'docs/a.md', data: '# A\n' },
  ]);
  await writeZipFile(join(root, 'void.zip'), []);

  const emptyRoot = join(ctx.fixtureTempDir, 'root-empty');
  const emptyRootDs = join(ctx.fixtureTempDir, 'root-empty-ds');
  await seedEmptyDirs(ctx.fixtureTempDir, ['root-empty', 'root-empty-ds']);
  await seedTree(emptyRootDs, { '.DS_Store': 'junk\n' });
  await seedEmptyDirs(ctx.fixtureTempDir, ['root-locked']);
  await seedTree(lockedRoot, { 'a.md': '# A\n' });

  // Permission bits that must be restored before the runner cleans up.
  await chmod(nostatsDir, 0o444);
  await chmod(lockedDir, 0o000);
  await chmod(lockedRoot, 0o000);
  const metadataRestricted = await stat(join(nostatsDir, 'a.txt')).then(() => false, () => true);
  const readRestricted = await readdir(lockedDir).then(() => false, () => true);

  try {
    await withServer({ root, noSettings: true }, async (server) => {
      // ---------- HTTP empty states ----------
      const shallow = await fetchText(`${server.url}/empty/`);
      checkEmpty(t, 'shallow', shallow.text, {
        kind: 'empty',
        state: 'shallow',
        actions: { parent: '/' },
        noHome: true,
        texts: ['<h1 id="empty-title">此目录为空</h1>', '<p class="empty-desc">暂无文件或子目录。</p>'],
      });
      t.includes('BRW-03 shallow: parent action is primary', emptySection(shallow.text), 'class="action primary"');

      const deep = await fetchText(`${server.url}/parent/child-empty/`);
      checkEmpty(t, 'deep', deep.text, {
        kind: 'empty',
        state: 'deep',
        actions: { parent: '/parent/', home: '/' },
        texts: ['<h1 id="empty-title">此目录为空</h1>'],
      });
      t.eq('BRW-03 deep: parent action is primary, home is the secondary text action', (() => {
        const section = emptySection(deep.text);
        const parentAt = section.indexOf('data-empty-action="parent"');
        const homeAt = section.indexOf('data-empty-action="home"');
        return [section.slice(0, parentAt).includes('class="action primary"'), parentAt < homeAt, !section.slice(parentAt, homeAt).includes('primary')];
      })(), [true, true, true]);

      const chinese = await fetchText(`${server.url}/${encodePath('中文 目录')}/${encodePath('空')}/`);
      checkEmpty(t, 'encoded deep', chinese.text, {
        kind: 'empty',
        state: 'deep',
        actions: { parent: `/${encodePath('中文 目录')}/`, home: '/' },
      });
      t.eq('BRW-03 encoded deep: parent link uses encoded path without double slash', {
        hasDouble: emptySection(chinese.text).includes('href="//'),
        parentEncoded: emptySection(chinese.text).includes(`href="/${encodePath('中文 目录')}/" data-empty-action="parent"`),
      }, { hasDouble: false, parentEncoded: true });

      // Default: every real entry is shown. Hidden directories, node_modules and
      // .DS_Store are ordinary rows, never filtered or counted in an empty state.
      const mixed = await fetchText(`${server.url}/filtered/`);
      t.eq('BRW-03 hidden directories and SKIP_DIRS are ordinary rows', {
        status: mixed.status,
        head: mixed.text.includes('class="dir-head"'),
        hiddenDir: mixed.text.includes('data-name=".hidden"'),
        modulesDir: mixed.text.includes('data-name="node_modules"'),
        empty: mixed.text.includes('class="empty-state"'),
        filteredAttr: mixed.text.includes('data-empty-filtered'),
      }, { status: 200, head: true, hiddenDir: true, modulesDir: true, empty: false, filteredAttr: false });

      const skipped = await fetchText(`${server.url}/skipped-only/`);
      t.eq('BRW-03 SKIP_DIRS-only directory lists its node_modules row', {
        status: skipped.status,
        row: skipped.text.includes('data-name="node_modules"'),
        empty: skipped.text.includes('class="empty-state"'),
      }, { status: 200, row: true, empty: false });

      const dsOnly = await fetchText(`${server.url}/ds-store-only/`);
      t.eq('BRW-03 .DS_Store-only directory lists .DS_Store as a file row', {
        status: dsOnly.status,
        row: dsOnly.text.includes('data-file=".DS_Store"'),
        empty: dsOnly.text.includes('class="empty-state"'),
      }, { status: 200, row: true, empty: false });

      const hiddenOnly = await fetchText(`${server.url}/hidden-dir-only/`);
      t.eq('BRW-03 hidden-directory-only directory lists the .hidden row', {
        status: hiddenOnly.status,
        row: hiddenOnly.text.includes('data-name=".hidden"'),
        empty: hiddenOnly.text.includes('class="empty-state"'),
      }, { status: 200, row: true, empty: false });

      const dsHidden = await fetchText(`${server.url}/ds-hidden/`);
      t.eq('BRW-03 .DS_Store plus hidden directory lists both rows', {
        status: dsHidden.status,
        dsStore: dsHidden.text.includes('data-file=".DS_Store"'),
        hiddenDir: dsHidden.text.includes('data-name=".hidden"'),
        empty: dsHidden.text.includes('class="empty-state"'),
      }, { status: 200, dsStore: true, hiddenDir: true, empty: false });

      const hiddenFile = await fetchText(`${server.url}/only-hidden-file/`);
      t.eq('BRW-03 hidden files are visible content, not empty', {
        status: hiddenFile.status,
        row: hiddenFile.text.includes('data-file=".env"'),
        empty: hiddenFile.text.includes('class="empty-state"'),
      }, { status: 200, row: true, empty: false });

      const filled = await fetchText(`${server.url}/filled/`);
      t.eq('BRW-03 filled directory keeps header and rows', {
        head: filled.text.includes('class="dir-head"'),
        row: filled.text.includes('data-file="a.md"'),
        empty: filled.text.includes('empty-state'),
      }, { head: true, row: true, empty: false });

      const indexListing = await fetchText(`${server.url}/index-only/`);
      const indexFile = await fetchText(`${server.url}/index-only/index.html`);
      t.eq('BRW-03 directories list index.html instead of serving it', {
        status: indexListing.status,
        row: indexListing.text.includes('data-file="index.html"'),
        rendered: indexListing.text.includes('<h1>INDEX</h1>'),
        direct: indexFile.text.includes('<h1>INDEX</h1>'),
      }, { status: 200, row: true, rendered: false, direct: true });

      if (metadataRestricted) {
        const nostats = await fetchText(`${server.url}/nostats/`);
        checkEmpty(t, 'metadata failures', nostats.text, {
          kind: 'filtered',
          state: 'filtered',
          filtered: 2,
          actions: { parent: '/' },
          noHome: true,
          texts: ['<h1 id="empty-title">目录内容未显示</h1>', '<p class="empty-desc">暂无可显示的内容。</p>', '<span>2 项未显示</span>', 'data-icon="info"'],
        });
        t.eq('BRW-03 metadata-failure copy never exposes skip rules or hidden names', ['node_modules', '隐藏或跳过', '被过滤'].filter((word) => nostats.text.includes(word)), []);
      } else {
        t('BRW-03 metadata-failure state skipped (process can stat mode-0444 entries as root)', true);
      }

      if (readRestricted) {
        const locked = await fetchText(`${server.url}/locked/`);
        t.eq('BRW-03 read_dir failure is a 403 error page', {
          status: locked.status,
          html: (locked.headers.get('content-type') || '').includes('text/html'),
          errorPage: locked.text.includes('data-error-page="1"'),
          title: locked.text.includes('<h1>无法访问</h1>'),
          message: locked.text.includes('目录加载失败，请稍后重试'),
          errorIcon: locked.text.includes('data-icon="error"') && locked.text.includes('class="error-icon"'),
          emptyIcon: locked.text.includes('class="empty-icon"'),
          dirHead: locked.text.includes('class="dir-head"'),
          dirList: locked.text.includes('class="dir-list"'),
          crumbs: locked.text.includes('class="gap-crumb"'),
        }, {
          status: 403, html: true, errorPage: true, title: true, message: true,
          errorIcon: true, emptyIcon: false, dirHead: false, dirList: false, crumbs: false,
        });
      } else {
        t('BRW-03 read_dir-failure page skipped (process can read mode-000 dir as root)', true);
      }

      // ---------- Archive virtual empty states ----------
      const archEmpty = await fetchText(`${server.url}/arch.zip/empty/`);
      const archSection = checkEmpty(t, 'archive deep empty', archEmpty.text, {
        kind: 'empty',
        state: 'deep',
        actions: { parent: '/arch.zip/', home: '/' },
        scenes: { parent: 'extract', home: 'generic' },
        texts: ['<h1 id="empty-title">此目录为空</h1>'],
      });
      t.eq('BRW-03 archive empty keeps the island head above the empty state', {
        head: archEmpty.text.includes('class="island-head"'),
        stateBelowHead: archSection.includes('class="empty-state empty-a"'),
      }, { head: true, stateBelowHead: true });
      const archNested = await fetchText(`${server.url}/arch.zip/nested/deep-empty/`);
      checkEmpty(t, 'archive nested empty', archNested.text, {
        kind: 'empty',
        state: 'deep',
        actions: { parent: '/arch.zip/nested/', home: '/' },
        scenes: { parent: 'extract', home: 'generic' },
      });
      const voidArchive = await fetchText(`${server.url}/void.zip/`);
      checkEmpty(t, 'archive root empty', voidArchive.text, {
        kind: 'empty',
        state: 'shallow',
        actions: { parent: '/' },
        scenes: { parent: 'generic' },
        noHome: true,
        texts: ['<h1 id="empty-title">此目录为空</h1>', '<p class="empty-desc">暂无文件或子目录。</p>'],
      });
      t.eq('BRW-03 empty archive root still shows the archive island head', voidArchive.text.includes('class="island-head"'), true);

      // ---------- Filesystem-bound servers (empty root / locked root) ----------
      await withServer({ root: emptyRoot, noSettings: true }, async (emptyServer) => {
        const reply = await fetchText(`${emptyServer.url}/`);
        const section = checkEmpty(t, 'empty root', reply.text, {
          kind: 'empty',
          state: 'root',
          root: true,
          noHome: true,
          texts: ['<h1 id="empty-title">根目录为空</h1>', '<p class="empty-desc">暂无文件或子目录。添加后刷新页面即可查看。</p>'],
        });
        t.eq('BRW-03 empty root renders no actions at all', section.includes('data-empty-action'), false);
      });
      await withServer({ root: emptyRootDs, noSettings: true }, async (dsServer) => {
        const reply = await fetchText(`${dsServer.url}/`);
        t.eq('BRW-03 root with only .DS_Store is a normal listing', {
          status: reply.status,
          row: reply.text.includes('data-file=".DS_Store"'),
          empty: reply.text.includes('class="empty-state"'),
        }, { status: 200, row: true, empty: false });
      });
      // The real binary validates the root before serving: an unreadable root
      // fails startup (same contract as BRW-07 / RUN-02), it never reaches
      // the 403 error page. The in-process unit test still covers that 403
      // branch; see D11.
      const rootRestricted = await readdir(lockedRoot).then(() => false, () => true);
      if (rootRestricted) {
        const lockedCfg = join(ctx.fixtureTempDir, 'cfg-brw03-locked');
        const locked = spawnSync(
          ctx.binary,
          ['run', 'brw03-locked-root', '--root', lockedRoot, '--port', String(await freePort())],
          {
            env: { ...process.env, MIRADOR_CONFIG_DIR: lockedCfg },
            encoding: 'utf8',
            timeout: 15000,
          },
        );
        t.eq('BRW-03 unreadable root fails CLI startup', locked.status !== 0, true, `${locked.stderr || ''}${locked.stdout || ''}`);
        t.includes(
          'BRW-03 unreadable root reports the permission error',
          `${locked.stderr || ''}`,
          '根目录无法读取（权限不足）',
        );
      } else {
        t('BRW-03 unreadable-root startup check skipped (process can read mode-000 root as root)', true);
      }

      // ---------- Browser geometry: top alignment, icon centering, responsive actions ----------
      await ctx.withPage(async (page) => {
        await page.setViewport(1440, 900);
        await page.goto(`${server.url}/parent/child-empty/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        await page.evaluate(`sessionStorage.setItem('mirador:dir-return', JSON.stringify([{ dir: '/parent/child-empty/', at: Date.now(), y: 80 }]))`);
        await page.goto(`${server.url}/parent/child-empty/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        t.eq('BRW-03 empty directory does not mount dirrows or consume its return record', await page.evaluate(`({
          mounted: window.__miradorIslands?.mounted.includes('dirrows') === true,
          kept: sessionStorage.getItem('mirador:dir-return') !== null,
          islands: document.body.dataset.islands,
        })`), { mounted: false, kept: true, islands: 'appearance nav totop scrollbar' });

        // Only-subdirectory directories have dirrows/dirzip but no file-row
        // `.more-menu` root; listing `more` would report a missing island root.
        await page.goto(`${server.url}/only-dirs/`);
        await waitForMounted(page, 'dirrows');
        t.eq('BRW-03 directory with only subdirectories omits the more island without errors', await page.evaluate(`({
          mounted: window.__miradorIslands?.mounted.includes('more') === true,
          errors: window.__miradorIslands?.errors || [],
          islands: document.body.dataset.islands,
        })`), {
          mounted: false,
          errors: [],
          islands: 'appearance nav dirrows dirzip totop scrollbar',
        });
        await page.goto(`${server.url}/parent/child-empty/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        const geometry = await page.evaluate(`(() => {
          const state = document.querySelector('.empty-state');
          const circle = state.querySelector('.empty-icon');
          const glyph = circle.querySelector('.icon');
          const card = document.querySelector('.content-card');
          const c = circle.getBoundingClientRect();
          const g = glyph.getBoundingClientRect();
          const s = state.getBoundingClientRect();
          const k = card.getBoundingClientRect();
          return {
            circle: { w: c.width, h: c.height, cx: c.left + c.width / 2, cy: c.top + c.height / 2 },
            glyph: { w: g.width, h: g.height, cx: g.left + g.width / 2, cy: g.top + g.height / 2 },
            dx: Math.abs((c.left + c.width / 2) - (g.left + g.width / 2)),
            dy: Math.abs((c.top + c.height / 2) - (g.top + g.height / 2)),
            marginBottom: getComputedStyle(glyph).marginBottom,
            stateTop: s.top, cardTop: k.top, iconTop: c.top,
            overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
            iconBg: getComputedStyle(circle).backgroundColor,
            iconColor: getComputedStyle(circle).color,
            stateH: s.height, cardH: k.height,
          };
        })()`);
        t.eq('BRW-03 1440 empty icon is a centered 72px circle with a 36px glyph', [
          geometry.circle.w, geometry.circle.h, geometry.glyph.w, geometry.glyph.h,
          geometry.dx <= 0.5, geometry.dy <= 0.5, geometry.marginBottom,
        ], [72, 72, 36, 36, true, true, '0px']);
        t.eq('BRW-03 1440 empty state is top-aligned with the content island (not vertically centered)', [
          Math.abs(geometry.stateTop - geometry.cardTop) <= 1,
          geometry.cardH > geometry.stateH + 200,
          geometry.overflow,
        ], [true, true, true]);

        // Actions: filled primary parent + transparent secondary home, both >= 42px.
        t.eq('BRW-03 deep empty actions expose primary/secondary hierarchy', await page.evaluate(`(() => {
          const parent = document.querySelector('[data-empty-action="parent"]');
          const home = document.querySelector('[data-empty-action="home"]');
          const ps = getComputedStyle(parent);
          const hs = getComputedStyle(home);
          return {
            parentPrimary: parent.classList.contains('primary') && ps.backgroundColor !== 'rgba(0, 0, 0, 0)',
            homeSecondary: !home.classList.contains('primary') && hs.backgroundColor === 'rgba(0, 0, 0, 0)' && hs.color !== ps.color,
            heights: parent.getBoundingClientRect().height >= 42 && home.getBoundingClientRect().height >= 42,
          };
        })()`), { parentPrimary: true, homeSecondary: true, heights: true });

        // Error page uses the red error icon, clearly different from the empty icon.
        await page.goto(`${server.url}/does-not-exist/`);
        const errorState = await page.evaluate(`(() => {
          const error = document.querySelector('.empty-state[data-error-page="1"] .error-icon');
          const r = error.getBoundingClientRect();
          return { exists: Boolean(error), icon: error.querySelector('.icon')?.dataset.icon, bg: getComputedStyle(error).backgroundColor, color: getComputedStyle(error).color, w: r.width, h: r.height };
        })()`);
        t.eq('BRW-03 error pages use the red error icon, never the empty folder icon', {
          exists: errorState.exists,
          icon: errorState.icon,
          differsFromEmpty: errorState.bg !== geometry.iconBg || errorState.color !== geometry.iconColor,
          size: errorState.w === 72 && errorState.h === 72,
        }, { exists: true, icon: 'error', differsFromEmpty: true, size: true });
        t.eq('BRW-03 error page has no empty-state data attributes or folder icon', await page.evaluate(`(() => {
          const el = document.querySelector('.empty-state');
          return { kind: el?.hasAttribute('data-empty-kind'), folder: document.querySelector('.empty-icon') !== null, errorIcon: document.querySelector('.error-icon') !== null };
        })()`), { kind: false, folder: false, errorIcon: true });

        // Archive empty directory top-aligns directly under the island head.
        await page.goto(`${server.url}/arch.zip/empty/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        t.eq('BRW-03 archive empty state top-aligns under the island head', await page.evaluate(`(() => {
          const state = document.querySelector('.empty-state');
          const head = document.querySelector('.island-head');
          const card = document.querySelector('.content-card');
          const sr = state.getBoundingClientRect();
          const hr = head.getBoundingClientRect();
          const cr = card.getBoundingClientRect();
          return { belowHead: Math.abs(sr.top - hr.bottom) <= 1, cardBefore: cr.top < sr.top, overflow: document.documentElement.scrollWidth <= window.innerWidth + 1 };
        })()`), { belowHead: true, cardBefore: true, overflow: true });

        // Archive root shallow empty state shows only the parent action.
        await page.goto(`${server.url}/void.zip/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        t.eq('BRW-03 empty archive root keeps only the parent action under its island head', await page.evaluate(`({
          head: document.querySelector('.island-head') !== null,
          parent: document.querySelector('[data-empty-action="parent"]')?.getAttribute('href'),
          home: document.querySelector('[data-empty-action="home"]'),
          state: document.querySelector('.empty-state')?.dataset.emptyState,
        })`), { head: true, parent: '/', home: null, state: 'shallow' });

        // Narrow layout: 390px stack, 64px icon, full-width primary.
        await page.setViewport(390, 844);
        await page.goto(`${server.url}/parent/child-empty/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        const mobile = await page.evaluate(`(() => {
          const state = document.querySelector('.empty-state');
          const circle = state.querySelector('.empty-icon');
          const glyph = circle.querySelector('.icon');
          const card = document.querySelector('.content-card');
          const parent = document.querySelector('[data-empty-action="parent"]');
          const home = document.querySelector('[data-empty-action="home"]');
          const c = circle.getBoundingClientRect();
          const g = glyph.getBoundingClientRect();
          const s = state.getBoundingClientRect();
          const k = card.getBoundingClientRect();
          const pr = parent.getBoundingClientRect();
          const hr = home.getBoundingClientRect();
          return {
            circle: [c.width, c.height], glyph: [g.width, g.height],
            dx: Math.abs((c.left + c.width / 2) - (g.left + g.width / 2)),
            dy: Math.abs((c.top + c.height / 2) - (g.top + g.height / 2)),
            topOffset: c.top - k.top,
            parentW: pr.width, parentH: pr.height, homeW: hr.width, homeH: hr.height,
            stateW: s.width,
            stacked: pr.bottom <= hr.top,
            centeredHome: Math.abs((hr.left + hr.width / 2) - (pr.left + pr.width / 2)) <= 1,
            inside: pr.left >= 0 && pr.right <= innerWidth + 0.5 && hr.left >= 0 && hr.right <= innerWidth + 0.5,
            overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        })()`);
        t.eq('BRW-03 390 empty icon shrinks to a centered 64px circle / 30px glyph', [
          mobile.circle, mobile.glyph, mobile.dx <= 0.5, mobile.dy <= 0.5, Math.abs(mobile.topOffset - 52) <= 1,
        ], [[64, 64], [30, 30], true, true, true]);
        t.eq('BRW-03 390 actions stack with a full-width primary and centered text secondary', [
          mobile.parentH >= 48, mobile.parentW >= mobile.stateW - 44 - 1,
          mobile.homeW < mobile.parentW, mobile.homeH >= 40,
          mobile.stacked, mobile.centeredHome, mobile.inside, mobile.overflow,
        ], [true, true, true, true, true, true, true, true]);

        await page.setViewport(320, 720);
        await page.goto(`${server.url}/parent/child-empty/`);
        await page.waitFor("document.querySelector('.empty-state') !== null", 3000);
        t.eq('BRW-03 320 keeps both actions visible without horizontal overflow', await page.evaluate(`(() => {
          const state = document.querySelector('.empty-state');
          const actions = Array.from(document.querySelectorAll('[data-empty-action]'));
          return {
            overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
            statesFit: state.scrollWidth <= state.clientWidth + 1,
            count: actions.length,
            visible: actions.every((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 0.5; }),
            icon: document.querySelector('.empty-icon .icon')?.dataset.icon,
          };
        })()`), { overflow: true, statesFit: true, count: 2, visible: true, icon: 'folder' });

      });

    });
  } finally {
    await chmod(nostatsDir, 0o755).catch(() => {});
    await chmod(lockedDir, 0o755).catch(() => {});
    await chmod(lockedRoot, 0o755).catch(() => {});
  }
}
