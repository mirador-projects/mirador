// UI-07: unified loading overlay, scenes, lifecycle and navigation loading.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, withPage, installLoadingRecorder, readLoadingEvents, setNetworkLatency, sleep } from '../../support/harness.mjs';
import { click, press, inject, startSlowExternal } from './_interaction-common.mjs';
import { waitUntil } from './_shell-helpers.mjs';

async function scenesContract(t) {
  const scenes = await import('../../../web/src/ui/loading-scenes.ts');
  t.eq('six loading scenes are declared in order', [...scenes.LOADING_SCENES], ['extract', 'compress', 'format', 'preview', 'export', 'generic']);
  t.eq('isLoadingScene accepts every declared scene', scenes.LOADING_SCENES.every((scene) => scenes.isLoadingScene(scene)), true);
  t.eq('isLoadingScene rejects unknown and empty values', [scenes.isLoadingScene('zip'), scenes.isLoadingScene(''), scenes.isLoadingScene(null)], [false, false, false]);
  t.eq('error stage markup carries the error icon', scenes.LOADING_ERROR_ICON.includes('data-icon="error"') && scenes.LOADING_ERROR_ICON.includes('material-symbols-rounded'), true);
  for (const scene of scenes.LOADING_SCENES) {
    const svg = scenes.loadingSceneSvg(scene);
    t.eq(`scene ${scene} renders an inline labelled SVG frame`, svg.includes(`class="scene sc-${scene}"`) && svg.includes('viewBox="0 0 48 48"') && svg.includes('aria-hidden="true"'), true);
    t.eq(`scene ${scene} has no external resource or script`, /<script|https?:|href=|url\(/.test(svg), false);
  }
  const compress = scenes.loadingSceneSvg('compress');
  t.eq('compress scene reuses the extract box and document with no zipper pull', [compress.includes('zip-doc'), compress.includes('zip-tooth'), compress.includes('zip-spark'), compress.includes('zip-pull')], [true, true, true, false]);
  t.eq('unknown scene falls back to the generic frame', scenes.loadingSceneSvg('zip').includes('sc-generic'), true);
}

const showsOf = (log) => log.events.filter((event) => event.type === 'show');

async function slowPreview(t, page, server) {
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
  // Fast navigation never flashes the overlay.
  await installLoadingRecorder(page);
  await click(page, '.dir-row[data-file="doc.md"] a.nm');
  t.eq('fast navigation lands on the document', await page.waitFor(`location.pathname === '/doc.md' && document.readyState === 'complete'`, 6000), true);
  let log = await readLoadingEvents(page);
  t.eq(
    'fast navigation below the anti-flash delay shows no overlay',
    showsOf(log).length === 0 && (await page.evaluate(`document.querySelector('.loading-overlay') === null`)),
    true,
  );

  // Slow preview navigation.
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now()))); document.querySelector('.dir-row[data-file="doc.md"] a.nm').click()`);
  t.eq('slow preview navigation lands', await page.waitFor(`location.pathname === '/doc.md' && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  log = await readLoadingEvents(page);
  const show = showsOf(log)[0] || null;
  const settled = (show && show.settled) || show;
  const delay = show && log.clickAt ? show.t - log.clickAt : 0;
  t.eq('slow preview navigation shows one status card with the preview scene', Boolean(show && show.text === '正在加载…' && show.role === 'status' && show.live === 'polite' && show.stage && show.scene === 'preview'), true);
  t.eq('navigation overlay waits for the ~180ms anti-flash delay', delay >= 150 && delay <= 700, true);
  t.eq('navigation overlay runs the shared fade-in and preview scene animations', [show?.overlayAnimation, show?.cardAnimation, show?.sceneAnimations?.includes('pv-page'), show?.sceneAnimations?.includes('pv-back')], ['loading-overlay-in', 'loading-card-in', true, true]);
  t.eq('navigation overlay is a compact centered fixed card over a full-screen scrim', Boolean(settled && settled.position === 'fixed' && settled.full && settled.overlayOpacity === '1' && settled.dock === '' && settled.card && settled.card.width < 420 && settled.card.height < 150 && Math.abs(settled.card.left + settled.card.width / 2 - settled.viewport.width / 2) <= 2 && Math.abs(settled.card.top + settled.card.height / 2 - settled.viewport.height / 2) <= 2), true);
  t.eq(
    'client route completion closes the overlay and records one hide',
    log.events.some((event) => event.type === 'hide') &&
      (await page.evaluate(`document.querySelector('.loading-overlay') === null`)),
    true,
  );
  await page.evaluate(`history.back()`);
  t.eq('history back restores the directory', await page.waitFor(`location.pathname === '/' && document.readyState === 'complete'`, 5000), true);
  await sleep(350);
  t.eq('bfcache/history restore leaves no stale loading overlay', await page.evaluate(`document.querySelector('.loading-overlay') === null`), true);
  const restored = await readLoadingEvents(page);
  t.eq('restored page does not re-show the overlay', showsOf(restored).length, 1);
}

async function slowNavigationWithoutTimeout(t, page, server) {
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, '<a id="probe-timeout" href="/next.md" data-loading-scene="preview">slow</a>');
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`(() => {
    const real = window.setTimeout.bind(window);
    window.__navTimerRequests = [];
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 15000) window.__navTimerRequests.push(ms);
      return real(fn, ms, ...args);
    };
    document.getElementById('probe-timeout').click();
  })()`);
  await page.mustWaitFor(`document.querySelector('.loading-overlay') !== null`, 2500, 'slow navigation overlay');
  await sleep(450);
  t.eq(
    'slow navigation keeps the overlay while the request is still pending',
    await page.evaluate(`document.querySelector('.loading-overlay') !== null && location.pathname === '/doc.md'`),
    true,
  );
  t.eq(
    'slow navigation lands without a client timeout or error page',
    await page.waitFor(`location.pathname === '/next.md' && document.querySelector('.markdown-body') !== null && document.querySelector('.loading-overlay') === null && document.querySelector('[data-error-page]') === null`, 6000),
    true,
  );
  await setNetworkLatency(page, 0);
  const log = await readLoadingEvents(page);
  const show = showsOf(log)[0] || null;
  const hide = log.events.find((event) => event.type === 'hide') || null;
  const timers = await page.evaluate(`window.__navTimerRequests || []`);
  t.eq(
    'navigation schedules no 15000ms client timeout',
    timers,
    [],
  );
  t.eq(
    'slow navigation overlay stays until the page lands',
    Boolean(show && hide && hide.t - show.t >= 200) &&
      (await page.evaluate(`document.querySelector('.loading-overlay') === null`)),
    true,
  );
}

async function exclusions(t, page, server) {
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, `
    <a id="probe-blank" href="/next.md" target="_blank" data-loading-scene="preview">blank</a>
    <a id="probe-download-attr" href="/next.md" download data-loading-scene="preview">download</a>
    <a id="probe-download-query" href="/next.md?download=1" data-loading-scene="preview">query</a>
    <a id="probe-hash" href="#section-b" data-loading-scene="preview">hash</a>
    <a id="probe-same" href="/doc.md" data-loading-scene="preview">same</a>
    <a id="probe-zip" href="/folder/?download=zip" data-zip="1" data-loading-scene="preview">zip</a>
    <a id="probe-guard" href="/next.md" data-loading-scene="preview">guard</a>
    <a id="probe-no-loading" href="/next.md" data-loading-scene="preview" data-no-loading>no-loading</a>
    <a id="probe-prefetch" href="/next.md" rel="prefetch" data-loading-scene="preview">prefetch</a>
    <a id="probe-prerender" href="/next.md" rel="prerender" data-loading-scene="preview">prerender</a>
    <a id="probe-internal" href="/next.md?__mirador=export" data-loading-scene="preview">internal</a>
    <a id="probe-prepare" href="/next.md?prepare=1" data-loading-scene="preview">prepare</a>
    <a id="probe-asset" href="/_assets/app.js" data-loading-scene="preview">asset</a>
  `);
  await installLoadingRecorder(page);
  for (const id of ['probe-blank', 'probe-download-attr', 'probe-download-query']) {
    await page.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  }
  // Same-URL link: click it with preventDefault at the target phase (after the
  // capture-phase loading listener decided) so the page does not reload, and
  // verify no 180ms navigation timer was armed at all.
  await page.evaluate(`(() => {
    window.__timer180 = 0;
    const real = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => { if (ms === 180) window.__timer180 += 1; return real(fn, ms, ...args); };
    const a = document.getElementById('probe-same');
    a.addEventListener('click', (event) => event.preventDefault());
    a.click();
  })()`);
  await sleep(260);
  const samePage = await page.evaluate(`({ timers: window.__timer180, path: location.pathname + location.hash, overlay: document.querySelector('.loading-overlay') !== null })`);
  t.eq('a same-URL link never schedules the navigation overlay timer', [samePage.timers, samePage.path, samePage.overlay], [0, '/doc.md', false]);
  await page.evaluate(`document.getElementById('probe-hash').click()`);
  await sleep(200);
  await page.evaluate(`document.getElementById('probe-zip').click()`);
  await sleep(300);
  await page.send('Page.bringToFront');
  const stillHere = await page.evaluate(`location.pathname === '/doc.md' && location.hash === '#section-b' && document.querySelector('.loading-overlay') === null`);
  let log = await readLoadingEvents(page);
  t.eq('new-tab, download, hash and data-zip links never arm the navigation overlay', [stillHere, showsOf(log).length], [true, 0]);

  // Modifier clicks, non-left buttons and data-no-loading must bypass both the
  // loading timer and the app-shell client router. A late window listener
  // observes whether the router prevented default, then cancels the native
  // navigation so the probe never leaves /doc.md.
  const guardClick = (id, init = {}) => page.evaluate(`(() => new Promise((resolve) => {
    const a = document.getElementById(${JSON.stringify(id)});
    const real = window.setTimeout.bind(window);
    let timers = 0;
    window.setTimeout = (fn, ms, ...args) => { if (ms === 180) timers += 1; return real(fn, ms, ...args); };
    const onClick = (event) => {
      const before = event.defaultPrevented;
      event.preventDefault();
      window.setTimeout = real;
      window.removeEventListener('click', onClick);
      resolve({ before, timers });
    };
    window.addEventListener('click', onClick);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...${JSON.stringify(init)} }));
  }))()`);
  const modified = [];
  for (const [label, init] of [['meta', { metaKey: true }], ['ctrl', { ctrlKey: true }], ['shift', { shiftKey: true }], ['alt', { altKey: true }], ['middle', { button: 1 }]]) {
    modified.push([label, await guardClick('probe-guard', init)]);
  }
  const noLoading = await guardClick('probe-no-loading');
  const strictExcluded = [];
  for (const id of ['probe-prefetch', 'probe-prerender', 'probe-internal', 'probe-prepare', 'probe-asset']) {
    strictExcluded.push([id, await guardClick(id)]);
  }
  await sleep(260);
  const guardPath = await page.evaluate(`location.pathname + location.hash`);
  log = await readLoadingEvents(page);
  t.eq('modifier and non-left clicks are excluded from loading and client routing',
    [modified.map(([label, result]) => [label, result.before, result.timers]), guardPath, showsOf(log).length],
    [modified.map(([label]) => [label, false, 0]), '/doc.md#section-b', 0], JSON.stringify({ modified, guardPath }));
  t.eq('data-no-loading links are excluded from loading and client routing',
    [noLoading.before, noLoading.timers, guardPath], [false, 0, '/doc.md#section-b'], JSON.stringify(noLoading));
  log = await readLoadingEvents(page);
  t.eq('prefetch/prerender and internal-marker or asset links never trigger loading or client routing',
    [strictExcluded.map(([id, result]) => [id, result.before, result.timers]), guardPath, showsOf(log).length],
    [strictExcluded.map(([id]) => [id, false, 0]), '/doc.md#section-b', 0], JSON.stringify({ strictExcluded, guardPath }));

  // Removed search entry, form and continue-search link are gone from pages.
  t.eq('removed search entry, search form and continue-search link are absent',
    await page.evaluate(`!document.getElementById('search-open') && !document.getElementById('search-pop')
      && !document.getElementById('search-form') && !document.querySelector('.search-more')`), true);

  // data-loading overrides the copy and data-loading-scene overrides the scene.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, '<a id="probe-custom" href="/next.md" data-loading="正在打开报告…" data-loading-scene="format">custom</a>');
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now()))); document.getElementById('probe-custom').click()`);
  t.eq('custom-copy navigation lands', await page.waitFor(`location.pathname === '/next.md' && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  log = await readLoadingEvents(page);
  const custom = showsOf(log)[0] || null;
  t.eq('data-loading overrides the copy and data-loading-scene overrides the scene', Boolean(custom && custom.text.includes('正在打开报告') && custom.scene === 'format'), true);

  // External origin is never intercepted.
  const external = await startSlowExternal(450);
  try {
    await page.goto(`${server.url}/doc.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
    await inject(page, `<a id="probe-external" href="${external.url}" data-loading-scene="preview">external</a>`);
    await installLoadingRecorder(page);
    await click(page, '#probe-external');
    t.eq('external link navigates away normally', await page.waitFor(`location.origin !== ${JSON.stringify(server.url)} && document.readyState === 'complete'`, 6000), true);
    await page.goto(`${server.url}/doc.md`);
    log = await readLoadingEvents(page);
    t.eq('external navigation never shows the loading overlay', showsOf(log).length, 0);
  } finally {
    await external.close();
  }
}

async function formLoading(t, page, server) {
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, '<form id="probe-get" action="/next.md" method="get" data-loading-scene="preview"><input name="x" value="1"><button type="submit">go</button></form>');
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now()))); document.getElementById('probe-get').requestSubmit()`);
  t.eq('GET form submission navigates with its query', await page.waitFor(`location.pathname === '/next.md' && location.search === '?x=1' && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  let log = await readLoadingEvents(page);
  let show = showsOf(log)[0] || null;
  t.eq('marked GET form shows the preview overlay after the delay', Boolean(show && show.text === '正在加载…' && show.scene === 'preview' && show.t - log.clickAt >= 150), true);

  // POST form: the server answers 405 with the error page, but the navigation
  // itself is still a marked same-origin submit and gets the generic overlay.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, '<form id="probe-post" action="/" method="post" data-loading-scene="generic"><button type="submit">post</button></form>');
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now()))); document.getElementById('probe-post').requestSubmit()`);
  t.eq('POST form lands on the method-not-allowed error page', await page.waitFor(`location.pathname === '/' && document.readyState === 'complete' && document.querySelector('.empty-state h1')?.textContent === '请求无法处理'`, 9000), true);
  await setNetworkLatency(page, 0);
  log = await readLoadingEvents(page);
  show = showsOf(log)[0] || null;
  t.eq('marked POST form shows the generic overlay and copy', Boolean(show && show.text === '正在加载…' && show.scene === 'generic' && show.t - log.clickAt >= 150), true);

  // formtarget=_blank is excluded.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, '<form id="probe-blank-form" action="/next.md" method="get" target="_blank" data-loading-scene="preview"><button type="submit">blank</button></form>');
  await installLoadingRecorder(page);
  await page.evaluate(`document.getElementById('probe-blank-form').requestSubmit()`);
  await sleep(380);
  await page.send('Page.bringToFront');
  const kept = await page.evaluate(`location.pathname === '/doc.md' && document.querySelector('.loading-overlay') === null`);
  log = await readLoadingEvents(page);
  t.eq('formtarget=_blank form never arms the overlay on the current page', [kept, showsOf(log).length], [true, 0]);

  // Forms opting out with data-loading=off|none / data-no-loading, and
  // unmarked forms, are never intercepted by the app shell or the overlay.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, `
    <form id="probe-form-off" action="/next.md" method="get" data-loading="off" data-loading-scene="preview"><button type="submit">off</button></form>
    <form id="probe-form-none" action="/next.md" method="get" data-loading="none" data-loading-scene="preview"><button type="submit">none</button></form>
    <form id="probe-form-no-loading" action="/next.md" method="get" data-loading-scene="preview" data-no-loading><button type="submit">no-loading</button></form>
    <form id="probe-form-unmarked" action="/next.md" method="get"><button type="submit">unmarked</button></form>
  `);
  await installLoadingRecorder(page);
  const formGuard = async (id) => page.evaluate(`(() => new Promise((resolve) => {
    const form = document.getElementById(${JSON.stringify(id)});
    const onSubmit = (event) => {
      const before = event.defaultPrevented;
      event.preventDefault();
      window.removeEventListener('submit', onSubmit);
      resolve(before);
    };
    window.addEventListener('submit', onSubmit);
    form.requestSubmit();
  }))()`);
  const formGuards = [];
  for (const id of ['probe-form-off', 'probe-form-none', 'probe-form-no-loading', 'probe-form-unmarked']) {
    formGuards.push([id, await formGuard(id)]);
  }
  await sleep(300);
  await page.send('Page.bringToFront');
  log = await readLoadingEvents(page);
  t.eq('data-loading=off|none, data-no-loading and unmarked forms are not intercepted and never show loading',
    [formGuards.map(([id, before]) => [id, before]), showsOf(log).length, await page.evaluate(`location.pathname`)],
    [formGuards.map(([id]) => [id, false]), 0, '/doc.md'], JSON.stringify(formGuards));
}

async function operationScenes(t, page, server) {
  // Archive entry extraction uses the extract scene and copy.
  await page.goto(`${server.url}/sample.zip/docs/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now()))); document.querySelector('.dir-row[data-file="a.md"] a.nm').click()`);
  t.eq('archive entry navigation lands on the rendered document', await page.waitFor(`location.pathname === '/sample.zip/docs/a.md' && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  let log = await readLoadingEvents(page);
  let show = showsOf(log)[0] || null;
  t.eq('archive entry navigation uses the extract scene and copy', Boolean(show && show.text === '正在打开压缩包…' && show.scene === 'extract' && show.sceneAnimations.includes('ex-item') && show.t - log.clickAt >= 150), true);

  // Formatting: delayed cancellable format scene; cancel restores the source
  // silently and a retry can still succeed.
  await page.goto(`${server.url}/format.json`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('source')`, 3000);
  await page.evaluate(`(() => {
    const RealWorker = window.Worker;
    window.Worker = class {
      constructor(url, options) {
        this.inner = new RealWorker(url, options);
        this.inner.onmessage = (event) => window.setTimeout(() => { if (this.onmessage) this.onmessage(event); }, 700);
        this.inner.onerror = (event) => { if (this.onerror) this.onerror(event); };
      }
      postMessage(message) { this.inner.postMessage(message); }
      terminate() { this.inner.terminate(); }
    };
  })()`);
  await installLoadingRecorder(page);
  await click(page, '#format-toggle');
  const formatOverlay = await page.waitFor(`(() => { const o = document.querySelector('.loading-overlay'); return !!o && o.querySelector('.loading-stage')?.dataset.scene === 'format'; })()`, 2000);
  const formatLive = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); return { message: o?.querySelector('.loading-message')?.textContent, role: o?.querySelector('.loading-card')?.getAttribute('role'), cancelHidden: o?.querySelector('.loading-cancel')?.hidden, cancelText: o?.querySelector('.loading-cancel')?.textContent, cancelFocused: document.activeElement?.classList.contains('loading-cancel') || false, detailHidden: o?.querySelector('.loading-detail')?.hidden }; })()`);
  t.eq('slow format shows a cancellable format card after the delay without focusing 取消', [formatOverlay, formatLive.message, formatLive.role, formatLive.cancelHidden, formatLive.cancelText, formatLive.cancelFocused, formatLive.detailHidden], [true, '正在格式化…', 'status', false, '取消', false, true]);
  await click(page, '.loading-cancel');
  t.eq('cancelling format removes the overlay and leaves the original source untouched', await page.waitFor("document.querySelector('.loading-overlay') === null && document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false && document.getElementById('format-failure-dialog') === null", 4000), true);
  const afterCancel = await page.evaluate(`(() => { const b = document.getElementById('format-toggle'); return { disabled: b?.getAttribute('aria-disabled') || '', label: b?.querySelector('span:not(.icon)')?.textContent || '', pressed: b?.getAttribute('aria-pressed') || '' }; })()`);
  t.eq('cancelling format restores the format button to idle', [afterCancel.disabled, afterCancel.label, afterCancel.pressed], ['', '格式化', 'false']);
  await click(page, '#format-toggle');
  t.eq('format can be retried after cancel', await page.waitFor("document.querySelector('.loading-overlay .loading-cancel') !== null", 3000), true);
  t.eq('format completes and removes the overlay', await page.waitFor(`document.querySelector('.source-format-view code') !== null && document.querySelector('.loading-overlay') === null`, 8000), true);
  log = await readLoadingEvents(page);
  const formatShows = showsOf(log);
  t.eq('format overlay uses the format scene animation for each run', formatShows.length >= 2 && formatShows.every((item) => item.text.startsWith('正在格式化…') && item.scene === 'format' && item.sceneAnimations.includes('fm-check')), true);

  // Export PNG: centered scrim with a determinate progress bar and cancel.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
  await page.evaluate(`HTMLAnchorElement.prototype.click = function () { window.__lastSyntheticAnchor = this.href; };`);
  await installLoadingRecorder(page);
  // PNG export can finish between the waitFor and the next CDP round-trip when
  // the fixture has no images; sample the overlay from the DOM mutation that
  // introduces it so the live assertion cannot observe a removed overlay.
  await page.evaluate(`(() => {
    window.__exportPngLive = null;
    const capture = (overlay) => {
      const o = overlay || document.querySelector('.loading-overlay');
      const p = o && o.querySelector('.loading-progress');
      const card = o?.querySelector('.loading-card');
      if (!o || o.dataset.dock || !p || p.getAttribute('role') !== 'progressbar' || !card) return;
      window.__exportPngLive = {
        message: o.querySelector('.loading-message')?.textContent || '',
        detail: o.querySelector('.loading-detail')?.textContent || '',
        detailStyle: (() => {
          const detail = o.querySelector('.loading-detail');
          if (!detail) return null;
          const style = getComputedStyle(detail);
          return {
            whiteSpace: style.whiteSpace,
            textOverflow: style.textOverflow,
            overflow: style.overflow,
            overflowWrap: style.overflowWrap,
            minHeight: style.minHeight,
          };
        })(),
        now: p.getAttribute('aria-valuenow'),
        hidden: p.hidden,
        scene: o.querySelector('.loading-stage')?.dataset.scene || '',
        valueMin: p.getAttribute('aria-valuemin'),
        valueMax: p.getAttribute('aria-valuemax'),
        cancel: o.querySelector('.loading-cancel')?.textContent || '',
        cancelFocused: document.activeElement?.classList.contains('loading-cancel') || false,
        scrim: getComputedStyle(o).position === 'fixed' && Math.round(o.getBoundingClientRect().width) === window.innerWidth && Math.round(o.getBoundingClientRect().height) === window.innerHeight,
        centered: getComputedStyle(o).display === 'flex' && getComputedStyle(o).alignItems === 'center' && getComputedStyle(o).justifyContent === 'center',
      };
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches && node.matches('.loading-overlay')) capture(node);
          else if (node.querySelector) { const overlay = node.querySelector('.loading-overlay'); if (overlay) capture(overlay); }
        }
      }
      capture();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-dock', 'role', 'aria-valuenow', 'hidden', 'data-scene'] });
    window.__exportPngObserver = observer;
  })()`);
  await click(page, '#export-png');
  const dock = await page.waitFor(`window.__exportPngLive !== null`, 3000);
  const exportLive = await page.evaluate(`(() => { window.__exportPngObserver?.disconnect(); return window.__exportPngLive || {}; })()`);
  t.eq('PNG export shows the centered export overlay with a determinate progress bar and cancel', [dock, exportLive.message.startsWith('正在导出…'), exportLive.scene, exportLive.hidden, /^\d+$/.test(exportLive.now || ''), exportLive.valueMin, exportLive.valueMax, exportLive.cancel, exportLive.cancelFocused, exportLive.scrim, exportLive.centered], [true, true, 'export', false, true, '0', '100', '取消', false, true, true]);
  t.eq('export progress detail renders as a single fixed-height ellipsized line', [
    exportLive.detail.length > 0,
    Array.from(exportLive.detail).length <= 72,
    exportLive.detailStyle?.whiteSpace,
    exportLive.detailStyle?.textOverflow,
    exportLive.detailStyle?.overflow,
    exportLive.detailStyle?.minHeight,
    exportLive.detailStyle?.overflowWrap !== 'anywhere',
  ], [true, true, 'nowrap', 'ellipsis', 'hidden', '18px', true]);
  t.eq('PNG export completes and removes the overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 10000), true);
  await page.waitFor(`(() => { const btn = document.getElementById('export-png'); return btn && !btn.disabled && !btn.classList.contains('is-done'); })()`, 2500);

  // Offline package: indeterminate progress while the server prepares the zip.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
  await page.evaluate(`HTMLAnchorElement.prototype.click = function () { window.__lastSyntheticAnchor = this.href; };`);
  await setNetworkLatency(page, 600);
  await click(page, '#export-html');
  await page.waitFor(`document.getElementById('export-menu')?.hidden === false && document.activeElement?.id === 'export-single'`, 2000);
  await click(page, '#export-offline');
  const ind = await page.waitFor(`(() => { const p = document.querySelector('.loading-progress'); return p && !p.hidden && p.classList.contains('is-indeterminate'); })()`, 3000);
  const indState = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); const p = o?.querySelector('.loading-progress'); const style = o ? getComputedStyle(o) : null; return { message: o?.querySelector('.loading-message')?.textContent, detail: o?.querySelector('.loading-detail')?.textContent, dock: o?.dataset.dock || '', now: p?.getAttribute('aria-valuenow'), valueText: p?.getAttribute('aria-valuetext'), cancel: o?.querySelector('.loading-cancel')?.textContent || '', cancelFocused: document.activeElement?.classList.contains('loading-cancel') || false, scrim: Boolean(style && style.position === 'fixed'), centered: Boolean(style && style.display === 'flex' && style.alignItems === 'center' && style.justifyContent === 'center') }; })()`);
  t.eq('offline export shows a centered indeterminate progress bar with an accessible value text and cancel', [ind, indState.message, indState.detail, indState.dock, indState.now, indState.valueText, indState.cancel, indState.cancelFocused, indState.scrim, indState.centered], [true, '正在导出…', '生成离线包', '', null, '生成离线包', '取消', false, true, true]);
  t.eq('offline export completes and removes the overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 10000), true);
  await setNetworkLatency(page, 0);

  // Cancelling the offline package stops the pending prepare and restores the UI.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
  await page.evaluate(`HTMLAnchorElement.prototype.click = function () { window.__lastSyntheticAnchor = this.href; }; window.__lastSyntheticAnchor = null;`);
  await setNetworkLatency(page, 1200);
  await click(page, '#export-html');
  await page.waitFor(`document.getElementById('export-menu')?.hidden === false && document.activeElement?.id === 'export-single'`, 2000);
  await click(page, '#export-offline');
  await page.mustWaitFor(`document.querySelector('.loading-overlay .loading-cancel') !== null`, 3000, 'offline export overlay');
  await click(page, '.loading-cancel');
  t.eq('cancelling offline export removes the overlay immediately', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  await sleep(700);
  const cancelledOffline = await page.evaluate(`({ overlay: document.querySelector('.loading-overlay') !== null, download: window.__lastSyntheticAnchor, toast: document.getElementById('mirador-toast')?.textContent || '', disabled: document.getElementById('export-html')?.disabled || false })`);
  t.eq('cancelled offline export downloads nothing and shows no error toast', [cancelledOffline.overlay, cancelledOffline.download, cancelledOffline.toast, cancelledOffline.disabled], [false, null, '', false]);
  await setNetworkLatency(page, 0);
}

async function folderZipLoading(t, page, server) {
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirzip')`, 3000);
  // Observe the AbortSignals passed to check/prepare and the token download
  // anchor without changing the request or the zip flow (browser boundary probe).
  await page.evaluate(`(() => {
    window.__checkSignals = [];
    window.__prepareSignals = [];
    window.__zipTokenAnchors = [];
    const real = window.fetch.bind(window);
    window.__origFetchForZip = window.fetch;
    window.fetch = (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      const record = (list) => {
        const entry = { url, aborted: false };
        init.signal.addEventListener('abort', () => { entry.aborted = true; });
        list.push(entry);
      };
      if (url.includes('check=1') && init.signal) record(window.__checkSignals);
      if (url.includes('prepare=1') && init.signal) record(window.__prepareSignals);
      return real(input, init);
    };
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (String(this.href).includes('token=')) window.__zipTokenAnchors.push(this.href);
      return realClick.apply(this, arguments);
    };
  })()`);
  await setNetworkLatency(page, 900);

  // Check phase: a cancellable compress-scene card; cancel aborts only the check.
  await click(page, 'a[data-zip]');
  const checkable = await page.waitFor(`document.querySelector('.loading-overlay .loading-cancel') !== null`, 2000);
  const checkLive = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); const stage = o?.querySelector('.loading-stage'); const doc = stage?.querySelector('.zip-doc'); return { message: o?.querySelector('.loading-message')?.textContent, scene: stage?.dataset.scene, cancel: o?.querySelector('.loading-cancel')?.textContent, role: o?.querySelector('.loading-card')?.getAttribute('role'), expanded: o?.dataset.dock || '', cancelFocused: document.activeElement?.classList.contains('loading-cancel') || false, doc: !!doc, pull: !!stage?.querySelector('[class*="pull"]'), animations: [...new Set((doc?.getAnimations() || []).map((animation) => animation.animationName))] }; })()`);
  t.eq('folder zip shows a cancellable check loading card without focusing 取消', [checkable, checkLive.message, checkLive.scene, checkLive.cancel, checkLive.role, checkLive.expanded, checkLive.cancelFocused, checkLive.doc, checkLive.pull], [true, '正在检查文件夹…', 'compress', '取消', 'status', '', false, true, false]);
  t.eq('folder zip check phase keeps the compress scene animation', checkLive.animations.includes('zip-doc'), true);
  await click(page, '.loading-cancel');
  t.eq('cancel button aborts the folder zip check phase and removes the overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  const checkAborted = await waitUntil(page, `window.__checkSignals.length === 1 && window.__checkSignals[0].aborted === true`, { timeout: 2000 });
  t.eq('cancel button aborts the in-flight check request', checkAborted, true, JSON.stringify(await page.evaluate(`window.__checkSignals`)));
  await sleep(1100);
  const lateCheck = await page.evaluate(`({ overlay: document.querySelector('.loading-overlay') !== null, dialog: document.querySelector('.zip-confirm-overlay') !== null, prepares: window.__prepareSignals.length, anchors: window.__zipTokenAnchors.length, errorTone: document.querySelector('.loading-overlay[data-tone="error"]') !== null })`);
  t.eq('a cancelled check response never continues to prepare, download, dialog or error', [lateCheck.overlay, lateCheck.dialog, lateCheck.prepares, lateCheck.anchors, lateCheck.errorTone], [false, false, 0, 0, false]);

  // Check -> compress transition: the card copy switches and stays cancellable;
  // Escape during compression aborts the in-flight prepare request.
  await click(page, 'a[data-zip]');
  await page.mustWaitFor(`document.querySelector('.loading-overlay .loading-message')?.textContent === '正在检查文件夹…'`, 2000, 'check loading message');
  await page.mustWaitFor(`document.querySelector('.loading-overlay .loading-message')?.textContent === '正在压缩文件夹…'`, 4000, 'compress loading message');
  const compressLive = await page.evaluate(`({ message: document.querySelector('.loading-overlay .loading-message')?.textContent, tone: document.querySelector('.loading-overlay')?.dataset.tone, cancel: document.querySelector('.loading-overlay .loading-cancel')?.textContent, checks: window.__checkSignals.length, prepares: window.__prepareSignals.length })`);
  t.eq('folder zip switches the same card from check to compress with 取消 available', compressLive, { message: '正在压缩文件夹…', tone: 'busy', cancel: '取消', checks: 2, prepares: 1 });
  await press(page, 'Escape');
  t.eq('Escape cancels folder zip compression through the dismiss stack', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  const prepareAborted = await waitUntil(page, `window.__prepareSignals.length === 1 && window.__prepareSignals[0].aborted === true`, { timeout: 2000 });
  const completedCheckNotAborted = await page.evaluate(`window.__checkSignals[1].aborted === false`);
  t.eq('Escape aborts the in-flight prepare request without aborting the completed check', prepareAborted && completedCheckNotAborted, true, JSON.stringify(await page.evaluate(`({ checks: window.__checkSignals, prepares: window.__prepareSignals })`)));

  // Keyboard activation keeps focus on the trigger; cancelling the check card
  // restores focus to that trigger.
  await page.evaluate(`document.querySelector('a[data-zip]').focus()`);
  await press(page, 'Enter');
  await page.mustWaitFor(`document.querySelector('.loading-cancel') !== null`, 2500, 'keyboard zip overlay');
  t.eq('keyboard-opened zip overlay keeps focus on the trigger instead of focusing 取消', await page.evaluate(`document.activeElement?.matches('a[data-zip]') === true && !document.activeElement?.classList.contains('loading-cancel')`), true);
  await click(page, '.loading-cancel');
  await page.mustWaitFor(`document.querySelector('.loading-overlay') === null`, 3000, 'keyboard zip overlay closed');
  const focusRestored = await page.waitFor(`document.activeElement?.matches('a[data-zip]') === true`, 2000);
  t.eq('closing the folder zip loading returns focus to the triggering link', focusRestored, true);
  const thirdAborted = await waitUntil(page, `window.__checkSignals.length === 3 && window.__checkSignals[2].aborted === true && window.__prepareSignals.length === 1`, { timeout: 2000 });
  t.eq('cancelling the check phase aborts the check request and never starts prepare', thirdAborted, true, JSON.stringify(await page.evaluate(`({ checks: window.__checkSignals, prepares: window.__prepareSignals })`)));

  // Compress-phase cancel button: prepare is aborted, nothing downloads.
  await click(page, 'a[data-zip]');
  await page.mustWaitFor(`document.querySelector('.loading-overlay .loading-message')?.textContent === '正在压缩文件夹…'`, 4000, 'compress loading for cancel');
  await click(page, '.loading-cancel');
  t.eq('cancel button aborts folder zip preparation and removes the overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  const prepareCancelAborted = await waitUntil(page, `window.__prepareSignals.length === 2 && window.__prepareSignals[1].aborted === true`, { timeout: 2000 });
  t.eq('cancel button aborts the in-flight prepare request', prepareCancelAborted, true, JSON.stringify(await page.evaluate(`window.__prepareSignals`)));
  t.eq('cancelled check/compress runs never trigger a token download', await page.evaluate(`window.__zipTokenAnchors.length`), 0);
  await setNetworkLatency(page, 0);

  // Preflight failure (non-2xx JSON): same error card, body error copy, no prepare.
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*check=1*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    const body = Buffer.from(JSON.stringify({ error: '无法压缩这个文件夹，请稍后重试' })).toString('base64');
    page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 500, responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }], body }).catch(() => {});
  });
  const prepareBeforeCheckFailure = await page.evaluate(`window.__prepareSignals.length`);
  await click(page, 'a[data-zip]');
  const checkErrorShown = await page.waitFor(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`, 3000);
  const checkErrorState = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); const stage = o?.querySelector('.loading-stage'); return { message: o?.querySelector('.loading-message')?.textContent, cancel: o?.querySelector('.loading-cancel')?.textContent, scene: stage?.dataset.scene, icon: !!stage?.querySelector('.icon[data-icon="error"]'), focus: document.activeElement?.classList.contains('loading-cancel'), dialog: document.querySelector('.zip-confirm-overlay') !== null, prepares: window.__prepareSignals.length }; })()`);
  t.eq('failed check keeps the error card with the body error copy and no confirm dialog', [checkErrorShown, checkErrorState.message, checkErrorState.cancel, checkErrorState.scene, checkErrorState.icon, checkErrorState.focus, checkErrorState.dialog, checkErrorState.prepares], [true, '无法压缩这个文件夹，请稍后重试', '关闭', 'error', true, false, false, prepareBeforeCheckFailure]);
  await sleep(320);
  t.eq('preflight error-tone card stays until dismissed', await page.evaluate(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`), true);
  await press(page, 'Escape');
  t.eq('Escape dismisses the preflight error card through the layer stack', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2000), true);
  await page.send('Fetch.disable');

  // Preflight failure (2xx JSON without a skipped array): fallback copy.
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*check=1*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    const body = Buffer.from(JSON.stringify({ ok: true })).toString('base64');
    page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }], body }).catch(() => {});
  });
  await click(page, 'a[data-zip]');
  const fallbackShown = await page.waitFor(`document.querySelector('.loading-overlay')?.dataset.tone === 'error' && document.querySelector('.loading-overlay .loading-message')?.textContent === '压缩失败，请稍后重试'`, 3000);
  t.eq('check JSON without a skipped array falls back to 压缩失败，请稍后重试', fallbackShown, true);
  await click(page, '.loading-cancel');
  await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2000);
  await page.send('Fetch.disable');

  // Prepare failure after a successful check: existing error card and copy.
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*prepare=1*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    const body = Buffer.from(JSON.stringify({ error: '压缩失败，请稍后重试' })).toString('base64');
    page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 500, responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }], body }).catch(() => {});
  });
  const checksBeforePrepareFailure = await page.evaluate(`window.__checkSignals.length`);
  await click(page, 'a[data-zip]');
  const errorShown = await page.waitFor(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`, 3000);
  const errorState = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); const stage = o?.querySelector('.loading-stage'); return { message: o?.querySelector('.loading-message')?.textContent, cancel: o?.querySelector('.loading-cancel')?.textContent, scene: stage?.dataset.scene, icon: !!stage?.querySelector('.icon[data-icon="error"]'), animation: !!stage?.querySelector('.scene'), focus: document.activeElement?.classList.contains('loading-cancel'), dialog: document.querySelector('.zip-confirm-overlay') !== null, checks: window.__checkSignals.length }; })()`);
  t.eq('failed zip prepare keeps the same card in error tone with an error icon and 关闭 action without focusing it', [errorShown, errorState.message, errorState.cancel, errorState.scene, errorState.icon, errorState.animation, errorState.focus, errorState.dialog, errorState.checks], [true, '压缩失败，请稍后重试', '关闭', 'error', true, false, false, false, checksBeforePrepareFailure + 1]);
  await sleep(320);
  t.eq('error-tone card stays until dismissed', await page.evaluate(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`), true);
  await press(page, 'Escape');
  t.eq('Escape dismisses the error-tone card through the layer stack', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2000), true);
  await page.send('Fetch.disable');
}

async function folderZipNoTimeout(t, page, server) {
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirzip')`, 3000);
  await setNetworkLatency(page, 1200);
  // Record whether the removed 120000ms ZIP timeout is still scheduled.
  await page.evaluate(`(() => {
    window.__zipTimerRequests = [];
    const real = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 120000) window.__zipTimerRequests.push(ms);
      return real(fn, ms, ...args);
    };
  })()`);
  await click(page, 'a[data-zip]');
  await page.mustWaitFor(`document.querySelector('.loading-overlay .loading-cancel') !== null`, 2500, 'zip check overlay');
  await sleep(350);
  const checking = await page.evaluate(`({ requests: window.__zipTimerRequests || [], message: document.querySelector('.loading-message')?.textContent || '', tone: document.querySelector('.loading-overlay')?.dataset.tone || '' })`);
  t.eq('folder zip no longer schedules the removed 120000ms timeout', checking.requests, []);
  t.eq('pending folder zip check stays cancellable in busy tone', [checking.message, checking.tone], ['正在检查文件夹…', 'busy']);
  await page.mustWaitFor(`document.querySelector('.loading-overlay .loading-message')?.textContent === '正在压缩文件夹…'`, 4000, 'zip compress overlay');
  const compressing = await page.evaluate(`({ requests: window.__zipTimerRequests || [], message: document.querySelector('.loading-message')?.textContent || '', tone: document.querySelector('.loading-overlay')?.dataset.tone || '', cancel: document.querySelector('.loading-cancel')?.textContent || '', timeoutCopy: document.body.textContent.includes('压缩超时，请重试') })`);
  t.eq('pending folder zip compression still waits without a fixed timeout or timeout copy', [compressing.requests, compressing.message, compressing.tone, compressing.cancel, compressing.timeoutCopy], [[], '正在压缩文件夹…', 'busy', '取消', false]);
  await click(page, '.loading-cancel');
  t.eq('cancelling pending folder zip still removes the overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  await setNetworkLatency(page, 0);
}

async function legacyNavigationGuards(t, ctx) {
  // The standalone multi-root selection page boots through the legacy path
  // (no app shell) and installs the navigation-loading click/submit listener.
  // Its marked links must arm the 180ms timer; modifier/non-left clicks and
  // data-loading=off|none / data-no-loading must never arm it.
  await withServer({
    roots: [{ name: '文档', path: ctx.fixtureRoot }, { name: '副本', path: ctx.fixtureRoot }],
    noSettings: true,
  }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await page.goto(`${server.url}/`);
      await page.mustWaitFor(`document.body.dataset.page === 'roots' && Boolean(document.querySelector('[data-roots-grid]'))`, 6000, 'selection page');
      await inject(page, `
        <a id="legacy-marked" href="/next-root.md" data-loading-scene="preview">marked</a>
        <a id="legacy-off" href="/next-root.md" data-loading="off" data-loading-scene="preview">off</a>
        <a id="legacy-none" href="/next-root.md" data-loading="none" data-loading-scene="preview">none</a>
        <a id="legacy-no-loading" href="/next-root.md" data-loading-scene="preview" data-no-loading>no-loading</a>
      `);
      const probe = (id, init = {}) => page.evaluate(`(() => new Promise((resolve) => {
        const real = window.setTimeout.bind(window);
        let timers = 0;
        window.setTimeout = (fn, ms, ...args) => { if (ms === 180) timers += 1; return real(fn, ms, ...args); };
        const a = document.getElementById(${JSON.stringify(id)});
        const onClick = (event) => {
          event.preventDefault();
          window.setTimeout = real;
          window.removeEventListener('click', onClick);
          resolve(timers);
        };
        window.addEventListener('click', onClick);
        a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...${JSON.stringify(init)} }));
      }))()`);
      const markedTimers = await probe('legacy-marked');
      const excluded = [];
      for (const [label, init] of [['meta', { metaKey: true }], ['ctrl', { ctrlKey: true }], ['shift', { shiftKey: true }], ['alt', { altKey: true }], ['middle', { button: 1 }]]) {
        excluded.push([label, await probe('legacy-marked', init)]);
      }
      for (const id of ['legacy-off', 'legacy-none', 'legacy-no-loading']) {
        excluded.push([id, await probe(id)]);
      }
      t.eq('UI-07 marked links arm the legacy 180ms navigation timer', markedTimers >= 1, true, `timers=${markedTimers}`);
      t.eq('UI-07 modifier/non-left clicks and data-loading=off|none / data-no-loading never arm the legacy navigation timer',
        excluded.map(([label, timers]) => [label, timers]),
        excluded.map(([label]) => [label, 0]), JSON.stringify(excluded));
    });
  });
}

// A check-phase cancel must reach the server, not only the browser: a folder
// with 20k subdirectories (40k entries) keeps the server walk busy long enough to abort
// mid-traversal and assert the --verbose cancellation log.
async function createManyEntriesRoot(parent) {
  const root = join(parent, 'check-cancel-root');
  const big = join(root, 'big');
  await mkdir(big, { recursive: true });
  const pending = [];
  for (let d = 0; d < 20000; d += 1) {
    const dir = join(big, `d${String(d).padStart(5, '0')}`);
    await mkdir(dir);
    pending.push(writeFile(join(dir, 'f.txt'), 'x'));
    if (pending.length >= 500) await Promise.all(pending.splice(0));
  }
  await Promise.all(pending);
  return root;
}

async function waitForServerLog(server, from, needle, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.log().slice(from).includes(needle)) return true;
    await sleep(20);
  }
  return false;
}

async function folderZipCheckCancel(t, ctx) {
  const work = join(ctx.fixtureTempDir, 'folder-zip-check-cancel');
  const root = await createManyEntriesRoot(work);
  const tmpDir = join(work, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  try {
    await withServer(
      { root, noSettings: true, extraArgs: ['--verbose'], env: { TMPDIR: tmpDir } },
      async (server) => {
        // Measure a full preflight first so the cancel lands while the server is still walking.
        const started = performance.now();
        const full = await fetch(`${server.url}/big/?download=zip&check=1`);
        const fullJson = await full.json();
        const fullMs = Math.round(performance.now() - started);
        t.eq('UI-07 big folder preflight is slow enough to cancel mid-walk', [full.status, Array.isArray(fullJson.skipped), fullMs > 20], [200, true, true], `fullMs=${fullMs}`);
        await ctx.withPage(async (page) => {
          await page.goto(`${server.url}/`);
          await page.waitFor(`window.__miradorIslands?.mounted.includes('dirzip')`, 4000);
          await page.evaluate(`(() => {
            window.__checkSignals = [];
            window.__prepareSignals = [];
            window.__tokenAnchors = [];
            const real = window.fetch.bind(window);
            window.fetch = (input, init = {}) => {
              const url = typeof input === 'string' ? input : input?.url || '';
              const record = (list) => {
                const entry = { url, aborted: false };
                init.signal?.addEventListener('abort', () => { entry.aborted = true; });
                list.push(entry);
              };
              if (url.includes('check=1') && init.signal) record(window.__checkSignals);
              if (url.includes('prepare=1') && init.signal) record(window.__prepareSignals);
              return real(input, init);
            };
            const realClick = HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click = function () {
              if (String(this.href).includes('token=')) window.__tokenAnchors.push(this.href);
              return realClick.apply(this, arguments);
            };
          })()`);
          const logFrom = server.log().length;
          const cancelDelay = Math.min(30, Math.max(4, Math.floor(fullMs / 6)));
          const cancelStarted = performance.now();
          const clicked = await page.evaluate(`(() => {
            const link = document.querySelector('.dir-row[data-name="big"] a[data-zip]');
            if (!link) return false;
            link.click();
            setTimeout(() => document.querySelector('.loading-cancel')?.click(), ${cancelDelay});
            return true;
          })()`);
          t.eq('UI-07 the big folder zip action starts the check loading', clicked, true);
          t.eq('UI-07 cancelling the check phase removes the loading overlay immediately', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
          const checkAborted = await waitUntil(page, `window.__checkSignals.length === 1 && window.__checkSignals[0].aborted === true`, { timeout: 2000 });
          t.eq('UI-07 cancelling the check phase aborts the in-flight check request', checkAborted, true, JSON.stringify(await page.evaluate(`window.__checkSignals`)));
          const cancelledLog = await waitForServerLog(server, logFrom, 'directory_zip_check: 请求已取消（客户端断开）');
          t.eq('UI-07 cancelling the check phase stops the server-side preflight walk (verbose log)', cancelledLog, true, server.log().slice(logFrom));
          // Ignoring the token would log near fullMs; an entry-boundary stop returns much sooner.
          const cancelMs = Math.round(performance.now() - cancelStarted);
          t.eq('UI-07 cancelling the check phase stops the walk before a full preflight completes', cancelledLog && cancelMs < Math.floor(fullMs * 0.75), true, `fullMs=${fullMs} cancelMs=${cancelMs} delay=${cancelDelay}`);
          await sleep(350);
          const afterCancel = await page.evaluate(`({ overlay: document.querySelector('.loading-overlay') !== null, dialog: document.querySelector('.zip-confirm-overlay') !== null, prepares: window.__prepareSignals.length, tokenAnchors: window.__tokenAnchors.length, errorTone: document.querySelector('.loading-overlay[data-tone="error"]') !== null })`);
          t.eq('UI-07 cancelling the check phase sends no prepare request, token download, dialog or error', [afterCancel.overlay, afterCancel.dialog, afterCancel.prepares, afterCancel.tokenAnchors, afterCancel.errorTone], [false, false, 0, 0, false]);
          const healthy = await fetch(`${server.url}/`);
          await healthy.arrayBuffer().catch(() => {});
          t.eq('UI-07 server stays healthy after the cancelled check walk', healthy.status, 200);
          const leftovers = (await readdir(tmpDir).catch(() => [])).filter((name) => name.startsWith('mirador-zip-'));
          t.eq('UI-07 cancelled check walk creates no temp zip archive', leftovers, []);
        });
      },
    );
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export async function run(t, ctx) {
  await scenesContract(t);
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await slowPreview(t, page, server);
      await slowNavigationWithoutTimeout(t, page, server);
      await exclusions(t, page, server);
      await formLoading(t, page, server);
      await operationScenes(t, page, server);
      await folderZipLoading(t, page, server);
      await folderZipNoTimeout(t, page, server);
    });
  });
  await legacyNavigationGuards(t, ctx);
  await folderZipCheckCancel(t, ctx);
}
