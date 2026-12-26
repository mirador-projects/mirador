// UI-07: unified loading overlay, scenes, lifecycle and navigation loading.
import { withServer, withPage, installLoadingRecorder, readLoadingEvents, setNetworkLatency, sleep } from '../../support/harness.mjs';
import { click, press, inject, startSlowExternal } from './_interaction-common.mjs';

async function scenesContract(t) {
  const scenes = await import('../../../web/src/ui/loading-scenes.ts');
  t.eq('six loading scenes are declared in order', [...scenes.LOADING_SCENES], ['extract', 'format', 'search', 'preview', 'export', 'generic']);
  t.eq('isLoadingScene accepts every declared scene', scenes.LOADING_SCENES.every((scene) => scenes.isLoadingScene(scene)), true);
  t.eq('isLoadingScene rejects unknown and empty values', [scenes.isLoadingScene('zip'), scenes.isLoadingScene(''), scenes.isLoadingScene(null)], [false, false, false]);
  t.eq('error stage markup carries the error icon', scenes.LOADING_ERROR_ICON.includes('data-icon="error"') && scenes.LOADING_ERROR_ICON.includes('material-symbols-rounded'), true);
  for (const scene of scenes.LOADING_SCENES) {
    const svg = scenes.loadingSceneSvg(scene);
    t.eq(`scene ${scene} renders an inline labelled SVG frame`, svg.includes(`class="scene sc-${scene}"`) && svg.includes('viewBox="0 0 48 48"') && svg.includes('aria-hidden="true"'), true);
    t.eq(`scene ${scene} has no external resource or script`, /<script|https?:|href=|url\(/.test(svg), false);
  }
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
  t.eq('fast navigation below the anti-flash delay shows no overlay', showsOf(log).length === 0 && log.events.some((event) => event.type === 'pagehide' && event.overlay === 'absent'), true);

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
  t.eq('pagehide clears the overlay and hides it before the snapshot', log.events.some((event) => event.type === 'pagehide' && event.overlay === 'absent') && log.events.some((event) => event.type === 'hide'), true);
  await page.evaluate(`history.back()`);
  t.eq('history back restores the directory', await page.waitFor(`location.pathname === '/' && document.readyState === 'complete'`, 5000), true);
  await sleep(350);
  t.eq('bfcache/history restore leaves no stale loading overlay', await page.evaluate(`document.querySelector('.loading-overlay') === null`), true);
  const restored = await readLoadingEvents(page);
  t.eq('restored page does not re-show the overlay', showsOf(restored).length, 1);
}

async function timeoutRecovery(t, page, server) {
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('nav')`, 3000);
  await inject(page, '<a id="probe-timeout" href="/next.md" data-loading-scene="preview">timeout</a>');
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => real(fn, ms === 15000 ? 450 : ms, ...args);
    sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now())));
    document.getElementById('probe-timeout').click();
  })()`);
  t.eq('stalled navigation still lands', await page.waitFor(`location.pathname === '/next.md' && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  const log = await readLoadingEvents(page);
  const show = showsOf(log)[0] || null;
  const hide = log.events.find((event) => event.type === 'hide') || null;
  t.eq('stalled navigation overlay auto-recovers on the 15s fallback timeout before pagehide', Boolean(show && hide && hide.t - show.t >= 200 && hide.t - show.t <= 900 && log.events.some((event) => event.type === 'pagehide' && event.overlay === 'absent')), true);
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

  // search-more is excluded even when it carries an explicit scene marker.
  await inject(page, '<a id="probe-more" class="search-more" href="/next.md" data-loading-scene="preview">more</a>');
  await installLoadingRecorder(page);
  await click(page, '#probe-more');
  t.eq('search-more link navigates', await page.waitFor(`location.pathname === '/next.md' && document.readyState === 'complete'`, 5000), true);
  log = await readLoadingEvents(page);
  t.eq('search-more link never arms the navigation overlay', showsOf(log).length, 0);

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
  t.eq('archive entry navigation uses the extract scene and copy', Boolean(show && show.text === '正在解压…' && show.scene === 'extract' && show.sceneAnimations.includes('ex-item') && show.t - log.clickAt >= 150), true);

  // Search form submit uses the search scene.
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('search')`, 3000);
  await installLoadingRecorder(page);
  await setNetworkLatency(page, 900);
  await page.evaluate(`sessionStorage.setItem('__loadingClickAt', String(Math.round(performance.now()))); document.getElementById('search-input').value = '关键词内容'; document.getElementById('search-form').requestSubmit()`);
  t.eq('search form lands on the search page', await page.waitFor(`location.pathname === '/search' && location.search.includes('q=') && document.readyState === 'complete'`, 9000), true);
  await setNetworkLatency(page, 0);
  log = await readLoadingEvents(page);
  show = showsOf(log)[0] || null;
  t.eq('search form navigation uses the search scene and copy', Boolean(show && show.text === '正在搜索…' && show.scene === 'search' && show.sceneAnimations.includes('se-lens') && show.t - log.clickAt >= 150), true);

  // Formatting: delayed non-cancellable format scene.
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
  const formatLive = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); return { message: o?.querySelector('.loading-message')?.textContent, role: o?.querySelector('.loading-card')?.getAttribute('role'), cancelHidden: o?.querySelector('.loading-cancel')?.hidden, detailHidden: o?.querySelector('.loading-detail')?.hidden }; })()`);
  t.eq('slow format shows a non-cancellable format card after the delay', [formatOverlay, formatLive.message, formatLive.role, formatLive.cancelHidden, formatLive.detailHidden], [true, '正在格式化…', 'status', true, true]);
  t.eq('format completes and removes the overlay', await page.waitFor(`document.querySelector('.source-format-view code') !== null && document.querySelector('.loading-overlay') === null`, 8000), true);
  log = await readLoadingEvents(page);
  show = showsOf(log)[0] || null;
  t.eq('format overlay uses the format scene animation and is recorded once', Boolean(show && show.text === '正在格式化…' && show.scene === 'format' && show.sceneAnimations.includes('fm-check')), true);

  // Export PNG: docked bottom card with a determinate progress bar.
  await page.goto(`${server.url}/doc.md`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 3000);
  await page.evaluate(`HTMLAnchorElement.prototype.click = function () { window.__lastSyntheticAnchor = this.href; };`);
  await installLoadingRecorder(page);
  // PNG export can finish between the waitFor and the next CDP round-trip when
  // the fixture has no images; sample the docked card from the DOM mutation
  // that introduces it so the live assertion cannot observe a removed overlay.
  await page.evaluate(`(() => {
    window.__exportPngLive = null;
    const capture = (overlay) => {
      const o = overlay || document.querySelector('.loading-overlay');
      const p = o && o.querySelector('.loading-progress');
      if (!o || o.dataset.dock !== 'bottom' || !p || p.getAttribute('role') !== 'progressbar') return;
      window.__exportPngLive = {
        message: o.querySelector('.loading-message')?.textContent || '',
        detail: o.querySelector('.loading-detail')?.textContent || '',
        now: p.getAttribute('aria-valuenow'),
        hidden: p.hidden,
        scene: o.querySelector('.loading-stage')?.dataset.scene || '',
        valueMin: p.getAttribute('aria-valuemin'),
        valueMax: p.getAttribute('aria-valuemax'),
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
  t.eq('PNG export shows the docked export scene with a determinate progress bar', [dock, exportLive.message.startsWith('正在导出…'), exportLive.scene, exportLive.hidden, /^\d+$/.test(exportLive.now || ''), exportLive.valueMin, exportLive.valueMax], [true, true, 'export', false, true, '0', '100']);
  t.eq('PNG export completes and removes the docked card', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 10000), true);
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
  const indState = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); const p = o?.querySelector('.loading-progress'); return { message: o?.querySelector('.loading-message')?.textContent, detail: o?.querySelector('.loading-detail')?.textContent, dock: o?.dataset.dock, now: p?.getAttribute('aria-valuenow'), valueText: p?.getAttribute('aria-valuetext') }; })()`);
  t.eq('offline export shows an indeterminate progress bar with an accessible value text', [ind, indState.message, indState.detail, indState.dock, indState.now, indState.valueText], [true, '正在导出…', '生成离线包', 'bottom', null, '生成离线包']);
  t.eq('offline export completes and removes the docked card', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 10000), true);
  await setNetworkLatency(page, 0);
}

async function folderZipLoading(t, page, server) {
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirzip')`, 3000);
  await setNetworkLatency(page, 2000);
  await click(page, 'a[data-zip]');
  const cancelable = await page.waitFor(`document.querySelector('.loading-cancel') !== null && document.activeElement?.classList.contains('loading-cancel')`, 2000);
  const zipLive = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); return { message: o?.querySelector('.loading-message')?.textContent, scene: o?.querySelector('.loading-stage')?.dataset.scene, cancel: o?.querySelector('.loading-cancel')?.textContent, role: o?.querySelector('.loading-card')?.getAttribute('role'), expanded: o?.dataset.dock || '' }; })()`);
  t.eq('folder zip shows a cancellable generic loading card and focuses 取消', [cancelable, zipLive.message, zipLive.scene, zipLive.cancel, zipLive.role, zipLive.expanded], [true, '正在压缩文件夹…', 'generic', '取消', 'status', '']);
  await click(page, '.loading-cancel');
  t.eq('cancel button aborts folder zip preparation and removes the overlay', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);

  await click(page, 'a[data-zip]');
  await page.waitFor(`document.querySelector('.loading-cancel') !== null`, 2000);
  await press(page, 'Escape');
  t.eq('Escape cancels folder zip preparation through the dismiss stack', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 3000), true);
  await setNetworkLatency(page, 0);

  // Real network interception turns prepare into a server error response.
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*prepare=1*', requestStage: 'Request' }] });
  page.cdp.on('Fetch.requestPaused', (params) => {
    const body = Buffer.from(JSON.stringify({ error: '压缩失败，请稍后重试' })).toString('base64');
    page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 500, responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }], body }).catch(() => {});
  });
  await click(page, 'a[data-zip]');
  const errorShown = await page.waitFor(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`, 3000);
  const errorState = await page.evaluate(`(() => { const o = document.querySelector('.loading-overlay'); const stage = o?.querySelector('.loading-stage'); return { message: o?.querySelector('.loading-message')?.textContent, cancel: o?.querySelector('.loading-cancel')?.textContent, scene: stage?.dataset.scene, icon: !!stage?.querySelector('.icon[data-icon="error"]'), animation: !!stage?.querySelector('.scene'), focus: document.activeElement?.classList.contains('loading-cancel') }; })()`);
  t.eq('failed zip prepare keeps the same card in error tone with an error icon and 关闭 action', [errorShown, errorState.message, errorState.cancel, errorState.scene, errorState.icon, errorState.animation, errorState.focus], [true, '压缩失败，请稍后重试', '关闭', 'error', true, false, true]);
  await sleep(320);
  t.eq('error-tone card stays until dismissed', await page.evaluate(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`), true);
  await press(page, 'Escape');
  t.eq('Escape dismisses the error-tone card through the layer stack', await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2000), true);
  await page.send('Fetch.disable');
}

async function folderZipTimeout(t, page, server) {
  await page.goto(`${server.url}/`);
  await page.waitFor(`window.__miradorIslands?.mounted.includes('dirzip')`, 3000);
  await setNetworkLatency(page, 1500);
  // Run the real 120s ZIP timeout branch at 300ms and record that the
  // production timer asked for the real value; unit contract pins 120000.
  await page.evaluate(`(() => {
    window.__zipTimerRequests = [];
    const real = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 120000) {
        window.__zipTimerRequests.push(ms);
        return real(fn, 300, ...args);
      }
      return real(fn, ms, ...args);
    };
  })()`);
  await click(page, 'a[data-zip]');
  const timedOut = await page.waitFor(
    `document.querySelector('.loading-overlay')?.dataset.tone === 'error' && document.querySelector('.loading-message')?.textContent === '压缩超时，请重试'`,
    5000,
  );
  const timeoutState = await page.evaluate(`(() => {
    const o = document.querySelector('.loading-overlay');
    const stage = o?.querySelector('.loading-stage');
    return {
      message: o?.querySelector('.loading-message')?.textContent || '',
      cancel: o?.querySelector('.loading-cancel')?.textContent || '',
      scene: stage?.dataset.scene || '',
      icon: !!stage?.querySelector('.icon[data-icon="error"]'),
      animation: !!stage?.querySelector('.scene'),
      focus: document.activeElement?.classList.contains('loading-cancel') || false,
      requests: window.__zipTimerRequests || [],
    };
  })()`);
  t.eq(
    'folder zip timeout switches the same card to error tone with 压缩超时，请重试 and 关闭',
    [
      timedOut,
      timeoutState.message,
      timeoutState.cancel,
      timeoutState.scene,
      timeoutState.icon,
      timeoutState.animation,
      timeoutState.focus,
    ],
    [true, '压缩超时，请重试', '关闭', 'error', true, false, true],
  );
  t.eq('folder zip timeout test drove the real 120000ms timer', timeoutState.requests, [120000]);
  await setNetworkLatency(page, 0);
  await sleep(320);
  t.eq(
    'folder zip timeout error card stays until dismissed',
    await page.evaluate(`document.querySelector('.loading-overlay')?.dataset.tone === 'error'`),
    true,
  );
  await press(page, 'Escape');
  t.eq(
    'Escape dismisses the folder zip timeout error card',
    await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2000),
    true,
  );
}

export async function run(t, ctx) {
  await scenesContract(t);
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await withPage(ctx.browser, async (page) => {
      await page.setViewport(1440, 900);
      await slowPreview(t, page, server);
      await timeoutRecovery(t, page, server);
      await exclusions(t, page, server);
      await formLoading(t, page, server);
      await operationScenes(t, page, server);
      await folderZipLoading(t, page, server);
      await folderZipTimeout(t, page, server);
    });
  });
}
