// UI-04: theme manifest, appearance overlay, six palettes and dark/print tokens.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  pressEscape, realClick, seedStorage, waitIsland, waitUntil,
} from './_shell-helpers.mjs';

const PALETTES = [
  ['tide', '潮蓝'],
  ['fog', '雾蓝灰'],
  ['moss', '苔绿'],
  ['clay', '暖陶'],
  ['dusk', '暮紫'],
  ['rose', '玫灰'],
];

function twoFrames(page) {
  return page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
}

async function stableCanvasData(page) {
  // Wait until the minimap canvas stops changing (lazy source highlight and
  // the minimap's 80ms color refresh can land after the first paint).
  let previous = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const current = await page.evaluate(`document.querySelector('.minimap canvas')?.toDataURL() || ''`);
    if (current && current === previous) return current;
    previous = current;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return previous;
}

async function appearanceState(page) {
  return page.evaluate(`(() => {
    const toggle = document.getElementById('appearance-toggle');
    const pop = document.getElementById('appearance-pop');
    const status = document.getElementById('appearance-status');
    return {
      toggleLabel: toggle.getAttribute('aria-label'),
      toggleTip: toggle.dataset.tip,
      expanded: toggle.getAttribute('aria-expanded'),
      controls: toggle.getAttribute('aria-controls'),
      hidden: pop.hidden,
      palette: document.documentElement.dataset.palette,
      theme: document.documentElement.dataset.theme || null,
      themeMode: document.documentElement.dataset.themeMode || null,
      storedPalette: localStorage.getItem('mirador-palette'),
      storedTheme: localStorage.getItem('mirador-theme'),
      statusText: status.textContent,
      statusVisible: status.classList.contains('is-visible'),
      checkedPalette: document.querySelector('[data-palette-opt][aria-checked="true"]')?.dataset.paletteOpt || null,
      checkedTheme: document.querySelector('[data-theme-opt][aria-checked="true"]')?.dataset.themeOpt || null,
      focus: document.activeElement?.id || document.activeElement?.getAttribute?.('data-palette-opt') || document.activeElement?.getAttribute?.('data-theme-opt') || '',
    };
  })()`);
}

export async function runUi04(t, ctx) {
  const root = ctx.fixtureRoot;
  // Plain-text source whose line color follows the palette; generated in the
  // temporary fixture copy so palette-only minimap repaints are observable.
  await writeFile(join(root, 'minimap.txt'), `${Array.from({ length: 300 }, (_, index) => `plain minimap line ${index + 1}`).join('\n')}\n`);

  await withServer({ root, noSettings: true }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('潮蓝')`, { timeout: 2000 });

      const initial = await page.evaluate(`(() => {
        const options = Array.from(document.querySelectorAll('[data-palette-opt]')).map((btn) => {
          const dot = btn.querySelector('.palette-dot');
          return {
            id: btn.dataset.paletteOpt,
            label: btn.textContent.trim(),
            role: btn.getAttribute('role'),
            checked: btn.getAttribute('aria-checked'),
            swatch: getComputedStyle(btn).getPropertyValue('--swatch-primary').trim(),
            swatch2: getComputedStyle(btn).getPropertyValue('--swatch-secondary').trim(),
            dot: dot ? { width: Number.parseFloat(getComputedStyle(dot).width), height: Number.parseFloat(getComputedStyle(dot).height), bg: getComputedStyle(dot).backgroundImage } : null,
          };
        });
        return {
          options,
          themes: Array.from(document.querySelectorAll('[data-theme-opt]')).map((btn) => ({
            id: btn.dataset.themeOpt,
            label: btn.textContent.trim(),
            role: btn.getAttribute('role'),
            checked: btn.getAttribute('aria-checked'),
          })),
          groups: Array.from(document.querySelectorAll('#appearance-pop [role="radiogroup"]')).map((group) => ({
            labelled: group.getAttribute('aria-labelledby'),
            label: document.getElementById(group.getAttribute('aria-labelledby'))?.textContent,
          })),
          status: { role: document.getElementById('appearance-status').getAttribute('role'), live: document.getElementById('appearance-status').getAttribute('aria-live') },
        };
      })()`);
      t.eq('UI-04 appearance lists six labeled palette radios in manifest order with role/aria',
        initial.options.map((option) => option.label).join('|') === PALETTES.map(([, label]) => label).join('|')
        && initial.options.every((option, index) => option.id === PALETTES[index][0] && option.role === 'radio')
        && initial.options.filter((option) => option.checked === 'true').length === 1
        && initial.options[0].checked === 'true', true, JSON.stringify(initial.options));
      t.eq('UI-04 appearance lists 3 theme radios and two labelled radiogroups',
        initial.themes.map((theme) => theme.label).join('|') === '跟随系统|浅色|深色'
        && initial.themes.every((theme) => theme.role === 'radio')
        && initial.themes[0].checked === 'true' && initial.themes.filter((theme) => theme.checked === 'true').length === 1
        && initial.groups.map((group) => group.label).join('|') === '色板|明暗'
        && initial.groups.every((group) => Boolean(group.labelled)), true, JSON.stringify({ themes: initial.themes, groups: initial.groups }));
      t.eq('UI-04 each palette exposes a distinct 16px dot swatch and theme status is a polite status region',
        new Set(initial.options.map((option) => option.swatch)).size === 6
        && new Set(initial.options.map((option) => option.swatch2)).size === 6
        && initial.options.every((option) => option.dot && option.dot.width === 16 && option.dot.height === 16 && option.dot.bg.includes('linear-gradient'))
        && initial.status.role === 'status' && initial.status.live === 'polite', true, JSON.stringify(initial.options));

      const start = await appearanceState(page);
      t.eq('UI-04 default appearance button reflects tide + system and the popover starts closed',
        start.toggleLabel === '外观：Material 3，潮蓝，跟随系统' && start.toggleTip === '潮蓝 · 跟随系统'
        && start.expanded === 'false' && start.hidden === true && start.controls === 'appearance-pop'
        && start.palette === 'tide' && start.theme === null && start.themeMode === 'system', true, JSON.stringify(start));

      // ---------- open + switch palette (status ~1.2s) ----------
      await realClick(page, '#appearance-toggle');
      t.eq('UI-04 clicking the appearance button opens the popover and updates aria-expanded',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false && document.getElementById('appearance-toggle')?.getAttribute('aria-expanded') === 'true'`, 1500), true);
      const lightPrimaryBefore = await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim()`);
      const clickAt = Date.now();
      await realClick(page, '[data-palette-opt="fog"]');
      const switched = await appearanceState(page);
      const fogPrimary = await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim()`);
      t.eq('UI-04 palette switch applies immediately, persists and updates button/status copy',
        switched.palette === 'fog' && switched.storedPalette === 'fog' && switched.checkedPalette === 'fog'
        && switched.checkedPalette !== 'tide' && fogPrimary !== lightPrimaryBefore && fogPrimary.length > 0
        && switched.statusText === '色板：雾蓝灰' && switched.statusVisible
        && switched.toggleLabel === '外观：Material 3，雾蓝灰，跟随系统' && switched.toggleTip === '雾蓝灰 · 跟随系统', true, JSON.stringify({ switched, fogPrimary, lightPrimaryBefore }));
      const statusGone = await waitUntil(page, `!document.getElementById('appearance-status').classList.contains('is-visible')`, { timeout: 2200 });
      const statusMs = Date.now() - clickAt;
      t.eq('UI-04 status feedback stays visible for about 1.2s then clears',
        statusGone && statusMs >= 1000 && statusMs <= 1900, true, `visibleMs=${statusMs}`);

      // ---------- theme modes ----------
      await realClick(page, '[data-theme-opt="dark"]');
      const dark = await appearanceState(page);
      const darkPrimary = await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim()`);
      t.eq('UI-04 dark mode applies, persists and reports 主题：深色 immediately',
        dark.theme === 'dark' && dark.themeMode === 'dark' && dark.storedTheme === 'dark'
        && dark.checkedTheme === 'dark' && darkPrimary !== fogPrimary && dark.statusText === '主题：深色'
        && dark.toggleLabel === '外观：Material 3，雾蓝灰，深色' && dark.hidden === false, true, JSON.stringify({ dark, darkPrimary }));
      await realClick(page, '[data-theme-opt="light"]');
      const light = await appearanceState(page);
      t.eq('UI-04 light mode sets data-theme/mode and persists',
        light.theme === 'light' && light.themeMode === 'light' && light.storedTheme === 'light'
        && light.checkedTheme === 'light' && light.statusText === '主题：浅色', true, JSON.stringify(light));
      await realClick(page, '[data-theme-opt="system"]');
      const system = await appearanceState(page);
      t.eq('UI-04 system mode removes data-theme and keeps data-theme-mode=system',
        system.theme === null && system.themeMode === 'system' && system.storedTheme === 'system'
        && system.checkedTheme === 'system' && system.statusText === '主题：跟随系统', true, JSON.stringify(system));

      // ---------- Esc / outside / focus restoration ----------
      await pressEscape(page);
      t.eq('UI-04 Escape closes appearance and restores focus to its toggle',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true && document.activeElement?.id === 'appearance-toggle'`, 1500), true);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await page.evaluate(`document.querySelector('[data-theme-opt="light"]').focus()`);
      await pressEscape(page);
      t.eq('UI-04 Escape from inside the options still restores focus to the toggle',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true && document.activeElement?.id === 'appearance-toggle'`, 1500), true);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 500, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 400, y: 500, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 400, y: 500, button: 'left', buttons: 0, clickCount: 1 });
      t.eq('UI-04 outside click closes the appearance popover',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true && document.getElementById('appearance-toggle')?.getAttribute('aria-expanded') === 'false'`, 1500), true);

      // ---------- persistence across reload + write failure ----------
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await realClick(page, '[data-palette-opt="dusk"]');
      await realClick(page, '[data-theme-opt="dark"]');
      await pressEscape(page);
      await page.reload();
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('暮紫')`, { timeout: 2000 });
      const persisted = await appearanceState(page);
      t.eq('UI-04 theme and palette choices persist across navigation',
        persisted.palette === 'dusk' && persisted.theme === 'dark' && persisted.themeMode === 'dark'
        && persisted.toggleLabel === '外观：Material 3，暮紫，深色', true, JSON.stringify(persisted));
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await page.evaluate(`(() => { window.__origSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('quota'); }; })()`);
      await realClick(page, '[data-palette-opt="rose"]');
      await realClick(page, '[data-theme-opt="light"]');
      const failedWrite = await appearanceState(page);
      t.eq('UI-04 localStorage write failure still switches palette and mode in memory',
        failedWrite.palette === 'rose' && failedWrite.theme === 'light' && failedWrite.themeMode === 'light'
        && failedWrite.checkedPalette === 'rose' && failedWrite.checkedTheme === 'light'
        && failedWrite.hidden === false && failedWrite.statusText === '主题：浅色'
        && failedWrite.storedPalette === 'dusk' && failedWrite.storedTheme === 'dark', true, JSON.stringify(failedWrite));
      await page.evaluate(`Storage.prototype.setItem = window.__origSetItem`);
      await page.reload();
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('暮紫')`, { timeout: 2000 });
      const afterFailedReload = await appearanceState(page);
      t.eq('UI-04 after a failed write a reload falls back to the last persisted choice',
        afterFailedReload.palette === 'dusk' && afterFailedReload.theme === 'dark', true, JSON.stringify(afterFailedReload));

      // ---------- invalid localStorage fallback ----------
      await seedStorage(page, { 'mirador-theme': 'sepia', 'mirador-palette': 'neon' });
      await page.reload();
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('潮蓝')`, { timeout: 2000 });
      const invalidBoth = await appearanceState(page);
      await seedStorage(page, { 'mirador-theme': 'dark', 'mirador-palette': 'neon' });
      await page.reload();
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('潮蓝')`, { timeout: 2000 });
      const invalidPalette = await appearanceState(page);
      await seedStorage(page, { 'mirador-theme': 'sepia', 'mirador-palette': 'moss' });
      await page.reload();
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('苔绿')`, { timeout: 2000 });
      const invalidTheme = await appearanceState(page);
      t.eq('UI-04 invalid theme/palette storage falls back independently to system/tide',
        invalidBoth.theme === null && invalidBoth.themeMode === 'system' && invalidBoth.palette === 'tide'
        && invalidBoth.checkedTheme === 'system' && invalidBoth.checkedPalette === 'tide'
        && invalidPalette.theme === 'dark' && invalidPalette.palette === 'tide' && invalidPalette.checkedPalette === 'tide'
        && invalidTheme.theme === null && invalidTheme.themeMode === 'system' && invalidTheme.palette === 'moss'
        && invalidTheme.checkedTheme === 'system' && invalidTheme.checkedPalette === 'moss', true,
        JSON.stringify({ invalidBoth, invalidPalette, invalidTheme }));
      await seedStorage(page, { 'mirador-theme': 'system', 'mirador-palette': 'tide' });
      await page.reload();
      await waitIsland(page, 'appearance');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('潮蓝')`, { timeout: 2000 });

      // ---------- mutual exclusion at desktop width (appearance / more / instance / nav) ----------
      await page.setViewport(1200, 800);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'appearance');
      await waitIsland(page, 'more');
      await waitIsland(page, 'nav');
      await waitUntil(page, `document.getElementById('appearance-toggle')?.getAttribute('aria-label')?.includes('潮蓝')`, { timeout: 2000 });
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`);
      t.eq('UI-04 plain slash no longer opens a search popover and leaves appearance open',
        await page.evaluate(`!document.getElementById('search-open') && !document.getElementById('search-pop') && !document.getElementById('search-input') && document.getElementById('appearance-pop')?.hidden === false && document.activeElement?.id === 'appearance-toggle'`), true);
      await pressEscape(page);
      t.eq('UI-04 Escape closes appearance and returns focus',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true && document.activeElement?.id === 'appearance-toggle'`, 1500), true);

      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      // The island-head "more" button is only visible on narrow viewports; at
      // 1200 the menu is still mounted, so drive its layer through the DOM click.
      await page.evaluate(`document.querySelector('.island-more .more-btn')?.click()`);
      t.eq('UI-04 opening the more menu dismisses the appearance popover',
        await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === false && document.getElementById('appearance-pop')?.hidden === true`, 1500), true);
      await realClick(page, '#appearance-toggle');
      t.eq('UI-04 opening appearance dismisses the more menu',
        await page.waitFor(`document.querySelector('.island-more .more-panel')?.hidden === true && document.getElementById('appearance-pop')?.hidden === false`, 1500), true);
      await realClick(page, '#instance-toggle');
      t.eq('UI-04 opening instance info dismisses appearance',
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === false && document.getElementById('appearance-pop')?.hidden === true`, 1500), true);
      await realClick(page, '#appearance-toggle');
      t.eq('UI-04 opening appearance dismisses instance info',
        await page.waitFor(`document.getElementById('instance-pop')?.hidden === true && document.getElementById('appearance-pop')?.hidden === false`, 1500), true);
      await realClick(page, '#nav-toggle');
      t.eq('UI-04 opening navigation dismisses appearance',
        await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false' && document.getElementById('appearance-pop')?.hidden === true`, 3000), true);
      await realClick(page, '#appearance-toggle');
      t.eq('UI-04 opening appearance dismisses navigation',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false && document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'true'`, 2000), true);
      await pressEscape(page);
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true`, 1500);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 400, button: 'none' });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 400, y: 400, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 400, y: 400, button: 'left', buttons: 0, clickCount: 1 });
      t.eq('UI-04 outside click closes appearance in the desktop layout too',
        await page.waitFor(`document.getElementById('appearance-pop')?.hidden === true`, 1500), true);

      // ---------- palette token matrix across system/light/dark ----------
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/doc.md`);
      await waitIsland(page, 'appearance');
      const tokenNames = await page.evaluate(`(() => {
        const names = new Set();
        for (const sheet of Array.from(document.styleSheets)) {
          try {
            const walk = (rules) => {
              for (const rule of Array.from(rules)) {
                if (rule.style) {
                  for (let index = 0; index < rule.style.length; index += 1) {
                    const name = rule.style[index];
                    if (name.startsWith('--md-sys-color-')) names.add(name);
                  }
                }
                if (rule.cssRules) walk(rule.cssRules);
              }
            };
            walk(sheet.cssRules);
          } catch { /* inaccessible sheet */ }
        }
        return [...names].sort();
      })()`);
      const requiredRoles = ['--md-sys-color-primary', '--md-sys-color-on-primary', '--md-sys-color-primary-container', '--md-sys-color-on-primary-container', '--md-sys-color-surface', '--md-sys-color-on-surface', '--md-sys-color-surface-container-high', '--md-sys-color-outline', '--md-sys-color-error'];
      t.eq('UI-04 stylesheets expose the required M3 color role token set', tokenNames.length >= 30 && requiredRoles.every((name) => tokenNames.includes(name)), true, `tokens=${tokenNames.length}`);

      const readTokens = async (palette, mode, scheme) => {
        await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        return page.evaluate(`(() => {
          const root = document.documentElement;
          root.dataset.palette = ${JSON.stringify(palette)};
          const mode = ${JSON.stringify(mode)};
          if (mode === 'light' || mode === 'dark') { root.dataset.theme = mode; root.dataset.themeMode = mode; }
          else { delete root.dataset.theme; root.dataset.themeMode = 'system'; }
          const out = {};
          for (const name of ${JSON.stringify(tokenNames)}) out[name] = getComputedStyle(root).getPropertyValue(name).trim();
          return out;
        })()`);
      };
      const matrix = [];
      for (const [palette] of PALETTES) {
        const systemLight = await readTokens(palette, 'system', 'light');
        const manualLight = await readTokens(palette, 'light', 'light');
        const systemDark = await readTokens(palette, 'system', 'dark');
        const manualDark = await readTokens(palette, 'dark', 'dark');
        const sameLight = tokenNames.every((name) => systemLight[name] === manualLight[name]);
        const sameDark = tokenNames.every((name) => systemDark[name] === manualDark[name]);
        matrix.push({
          palette,
          sameLight,
          sameDark,
          lightPrimary: manualLight['--md-sys-color-primary'],
          darkPrimary: manualDark['--md-sys-color-primary'],
          role: manualLight['--md-sys-color-primary'] !== manualDark['--md-sys-color-primary'],
          lightBody: manualLight['--md-sys-color-surface'],
          darkBody: manualDark['--md-sys-color-surface'],
        });
      }
      t.eq('UI-04 each of six palettes: system light/dark equals manual light/dark token-for-token',
        matrix.every((row) => row.sameLight && row.sameDark && row.role && row.lightBody !== row.darkBody), true, JSON.stringify(matrix));
      t.eq('UI-04 six palettes have distinct light primaries and distinct dark primaries',
        new Set(matrix.map((row) => row.lightPrimary)).size === 6 && new Set(matrix.map((row) => row.darkPrimary)).size === 6
        && matrix.every((row) => row.lightPrimary && row.darkPrimary), true, JSON.stringify(matrix.map((row) => [row.palette, row.lightPrimary, row.darkPrimary])));

      // Print falls back to light tokens even when the system prefers dark.
      await readTokens('tide', 'system', 'dark');
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      const printTokens = await page.evaluate(`(() => {
        const root = document.documentElement;
        root.dataset.palette = 'tide';
        delete root.dataset.theme;
        root.dataset.themeMode = 'system';
        return {
          primary: getComputedStyle(root).getPropertyValue('--md-sys-color-primary').trim(),
          scheme: getComputedStyle(root).colorScheme,
          body: getComputedStyle(document.body).backgroundColor,
        };
      })()`);
      t.eq('UI-04 print falls back to light tokens even under prefers-color-scheme: dark',
        printTokens.primary === matrix[0].lightPrimary && printTokens.scheme === 'light'
        && printTokens.body === 'rgb(255, 255, 255)', true,
        JSON.stringify({ printTokens, lightPrimary: matrix[0].lightPrimary }));
      await page.send('Emulation.setEmulatedMedia', { media: 'screen', features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      await page.evaluate(`(() => { const root = document.documentElement; root.dataset.palette = 'tide'; root.dataset.theme = 'system'; root.dataset.themeMode = 'system'; localStorage.setItem('mirador-theme', 'system'); localStorage.setItem('mirador-palette', 'tide'); })()`);

      // ---------- minimap: dark and palette-only switches repaint ----------
      await page.goto(`${server.url}/code.js`);
      await waitIsland(page, 'minimap');
      await waitIsland(page, 'appearance');
      // Wait for the real minimap model (not the initial "0" placeholder) plus
      // source highlight before sampling the canvas baseline.
      await page.mustWaitFor(`(() => {
        const mm = document.querySelector('.minimap');
        const code = document.querySelector('.source-wrap code');
        return Boolean(mm) && mm.dataset.fit === 'proportional' && Number(mm.dataset.lines) >= 300
          && document.querySelector('.minimap canvas')?.width > 0
          && (code?.classList.contains('hljs') || code?.dataset.highlightSkipped === '1');
      })()`, 8000, 'minimap model and source highlight settled');
      await twoFrames(page);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await twoFrames(page);
      const highlightedCanvasBefore = await stableCanvasData(page);
      await realClick(page, '[data-theme-opt="dark"]');
      const darkRepainted = await waitUntil(
        page,
        `document.querySelector('.minimap canvas').toDataURL() !== ${JSON.stringify(highlightedCanvasBefore)}`,
        { timeout: 3000 },
      );
      t.eq('UI-04 switching to dark mode repaints the highlighted-source minimap canvas',
        darkRepainted && await page.evaluate(`document.documentElement.dataset.theme === 'dark'`), true);
      await pressEscape(page);

      // Plain-text source colors come from the palette (`--md-sys-color-on-surface`),
      // so a palette-only switch is visible on the canvas. A direct data-palette
      // attribute change proves the observer watches the palette without the
      // appearance UI also touching data-theme-mode.
      await seedStorage(page, { 'mirador-theme': 'system', 'mirador-palette': 'tide' });
      await page.goto(`${server.url}/minimap.txt`);
      await waitIsland(page, 'minimap');
      await waitIsland(page, 'appearance');
      await page.mustWaitFor(`(() => {
        const mm = document.querySelector('.minimap');
        return Boolean(mm) && mm.dataset.fit === 'proportional' && Number(mm.dataset.lines) >= 300
          && document.querySelector('.minimap canvas')?.width > 0;
      })()`, 8000, 'plain-text minimap model settled');
      await twoFrames(page);
      const plainCanvasBefore = await stableCanvasData(page);
      await page.evaluate(`document.documentElement.dataset.palette = 'moss'`);
      t.eq('UI-04 a palette-only attribute change repaints the plain-text minimap canvas',
        await waitUntil(page, `document.querySelector('.minimap canvas').toDataURL() !== ${JSON.stringify(plainCanvasBefore)}`, { timeout: 3000 })
          && await page.evaluate(`document.documentElement.dataset.palette === 'moss'`), true);
      const paletteData = await page.evaluate(`document.querySelector('.minimap canvas').toDataURL()`);
      await realClick(page, '#appearance-toggle');
      await page.waitFor(`document.getElementById('appearance-pop')?.hidden === false`, 1500);
      await realClick(page, '[data-palette-opt="clay"]');
      t.eq('UI-04 switching the palette through appearance also repaints the plain-text minimap canvas',
        await waitUntil(page, `document.querySelector('.minimap canvas').toDataURL() !== ${JSON.stringify(paletteData)}`, { timeout: 3000 })
          && await page.evaluate(`document.documentElement.dataset.palette === 'clay'`), true);
      await pressEscape(page);
      await seedStorage(page, { 'mirador-theme': 'system', 'mirador-palette': 'tide' });
      await page.reload();
      await waitIsland(page, 'appearance');

      // ---------- boot script vs app.js failure ----------
      await seedStorage(page, { 'mirador-theme': 'dark', 'mirador-palette': 'dusk' });
      const blocked = await ctx.browser.openPage();
      try {
        await blocked.send('Network.enable');
        await blocked.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
        await blocked.setViewport(1440, 900);
        await blocked.goto(`${server.url}/doc.md`);
        await waitUntil(blocked, `document.documentElement.classList.contains('js')`, { timeout: 2500 });
        const boot = await blocked.evaluate(`({
          html: document.documentElement.className,
          theme: document.documentElement.dataset.theme || null,
          mode: document.documentElement.dataset.themeMode || null,
          palette: document.documentElement.dataset.palette,
          ready: document.documentElement.dataset.islandsReady || null,
          appearance: getComputedStyle(document.getElementById('appearance-toggle')).display,
          tocIsland: Boolean(document.getElementById('toc-island')),
          scrollbar: Boolean(document.querySelector('.card-scrollbar')),
          totop: Boolean(document.querySelector('.totop')),
        })`);
        t.eq('UI-04 app.js failure still applies persisted palette/theme from the head boot script',
          boot.html === 'js' && boot.theme === 'dark' && boot.mode === 'dark' && boot.palette === 'dusk'
          && boot.ready === null && boot.appearance !== 'none' && !boot.tocIsland && !boot.scrollbar && !boot.totop, true, JSON.stringify(boot));
      } finally {
        await blocked.close();
      }
      // ---------- boot script survives a throwing localStorage read ----------
      // Storage still holds dark+dusk from the previous assertion; when getItem
      // throws, the boot script must silently keep the server defaults.
      const denied = await ctx.browser.openPage();
      try {
        await denied.send('Page.enable');
        await denied.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Storage.prototype, 'getItem', { configurable: true, value() { throw new Error('storage denied'); } });` });
        await denied.send('Network.enable');
        await denied.send('Network.setBlockedURLs', { urls: ['*/_assets/app.js*'] });
        await denied.setViewport(1440, 900);
        await denied.goto(`${server.url}/doc.md`);
        await waitUntil(denied, `document.documentElement.classList.contains('js')`, { timeout: 2500 });
        const deniedState = await denied.evaluate(`({
          html: document.documentElement.className,
          theme: document.documentElement.dataset.theme || null,
          mode: document.documentElement.dataset.themeMode || null,
          palette: document.documentElement.dataset.palette,
          ready: document.documentElement.dataset.islandsReady || null,
          appearance: getComputedStyle(document.getElementById('appearance-toggle')).display,
        })`);
        t.eq('UI-04 localStorage read failure is caught by the boot script and keeps server defaults',
          [deniedState.html, deniedState.theme, deniedState.mode, deniedState.palette, deniedState.ready, deniedState.appearance !== 'none'],
          ['js', null, null, 'tide', null, true], JSON.stringify(deniedState));
      } finally {
        await denied.close();
      }
      await seedStorage(page, { 'mirador-theme': 'system', 'mirador-palette': 'tide' });
    }, { width: 1440, height: 900 });
  });
}
