// UI-10 runtime probes: registry/manifest cross-check, unknown-island
// diagnostics, and deferred when scheduling on the app-shell path.
import { newSettingsLink, withPage } from '../../support/harness.mjs';

// `roots` only mounts on the standalone multi-root selection page (UI-13);
// the single-root pages visited here cover every other registered island.
const ROOTS_ISLAND = 'roots';

const IDLE_PROBE_SOURCE = `(() => {
  window.__idleCallbacks = [];
  window.requestIdleCallback = (callback, options) => {
    const id = window.__idleCallbacks.length + 1;
    window.__idleCallbacks.push({ callback, options, cancelled: false });
    return id;
  };
  window.cancelIdleCallback = (id) => {
    const entry = window.__idleCallbacks[id - 1];
    if (entry) entry.cancelled = true;
  };
})();`;

const VISIBLE_PROBE_SOURCE = `(() => {
  window.__ioInstances = [];
  class IslandIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.targets = [];
      this.disconnected = false;
      window.__ioInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
    unobserve(target) { this.targets = this.targets.filter((item) => item !== target); }
    disconnect() { this.disconnected = true; }
    takeRecords() { return []; }
  }
  window.IntersectionObserver = IslandIntersectionObserver;
})();`;

const UNKNOWN_ISLAND_FETCH_SOURCE = `(() => {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await originalFetch(input, init);
    const headers = new Headers(init && init.headers);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (headers.get('X-Mirador-Page') === '1' && url.includes('/doc-plain.md') && !window.__injectedUnknownIsland) {
      window.__injectedUnknownIsland = true;
      const payload = await response.clone().json();
      // Put the unknown name first so later immediate islands prove that the
      // runtime reports it and still continues through the manifest.
      payload.islands = ['ghost-island', ...payload.islands];
      return new Response(JSON.stringify(payload), {
        status: response.status,
        headers: { 'content-type': 'application/json' },
      });
    }
    return response;
  };
})();`;

const MISSING_ROOT_FETCH_SOURCE = `(() => {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await originalFetch(input, init);
    const headers = new Headers(init && init.headers);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (headers.get('X-Mirador-Page') === '1' && url.includes('/doc-plain.md') && !window.__injectedMissingRoot) {
      window.__injectedMissingRoot = true;
      const payload = await response.clone().json();
      // dirrows is registered but only mounts where a directory row exists;
      // listing it on a document page must skip loudly instead of attaching
      // the island to an unrelated body/container.
      payload.islands = [...payload.islands, 'dirrows'];
      return new Response(JSON.stringify(payload), {
        status: response.status,
        headers: { 'content-type': 'application/json' },
      });
    }
    return response;
  };
})();`;

function manifestOf(page) {
  return page.evaluate(`(document.body.dataset.islands || '').split(/\\s+/).filter(Boolean)`);
}

export async function islandRegistryContract(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    const visited = [];
    const union = new Set();
    let registry = [];
    for (const path of ['/doc-plain.md', '/code.rs', '/', '/icons/', '/sample.zip/', '/encrypted.zip/']) {
      await page.goto(`${server.url}${path}`);
      await page.waitFor(
        `document.documentElement.dataset.appReady === '1' && (document.body.dataset.islands || '').length > 0`,
        8000,
      );
      const manifest = await manifestOf(page);
      const state = await page.evaluate(
        `({ registry: window.__miradorIslands.registry, errors: window.__miradorIslands.errors })`,
      );
      visited.push([path, manifest]);
      manifest.forEach((name) => union.add(name));
      registry = state.registry;
      t.eq(`island runtime reports no errors on ${path}`, state.errors, []);
    }

    await page.evaluate(`window.__miradorShell.navigate('/missing-page', 'generic')`);
    await page.waitFor(
      `location.pathname === '/missing-page' && document.documentElement.dataset.appReady === '1' && document.querySelector('[data-error-page]') !== null`,
      8000,
    );
    const errorManifest = await manifestOf(page);
    errorManifest.forEach((name) => union.add(name));
    t.eq('error page fallback uses the fixed chrome manifest', errorManifest, ['appearance', 'nav', 'totop', 'scrollbar']);

    const settingsLink = newSettingsLink(server);
    await page.goto(settingsLink);
    await page.waitFor(
      `window.__miradorIslands?.mounted.includes('settings') && window.__miradorIslands?.registry?.length === 18`,
      8000,
    );
    const settingsManifest = await manifestOf(page);
    settingsManifest.forEach((name) => union.add(name));
    const settingsState = await page.evaluate(
      `({ registry: window.__miradorIslands.registry, errors: window.__miradorIslands.errors })`,
    );
    registry = settingsState.registry;
    t.eq('settings page mounts only the settings island', settingsManifest, ['settings']);
    t.eq('settings page reports no island errors', settingsState.errors, []);

    t.eq('client registry declares all 18 islands', registry.length, 18);
    t.eq(
      'client registry includes the selection-page roots island',
      registry.includes(ROOTS_ISLAND),
      true,
    );
    t.eq(
      'representative page manifests plus the multi-root selection page cover every registered island',
      [...new Set([...union, ROOTS_ISLAND])].sort(),
      [...registry].sort(),
    );
    t.eq(
      'every manifest island name is registered by the client',
      visited.every(([, manifest]) => manifest.every((name) => registry.includes(name))),
      true,
    );
  });
}

export async function islandRuntimeDiagnostics(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: UNKNOWN_ISLAND_FETCH_SOURCE });
    await page.goto(`${server.url}/doc-plain.md`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 8000);
    const state = await page.evaluate(`({
      errors: window.__miradorIslands.errors,
      mounted: window.__miradorIslands.mounted,
      registry: window.__miradorIslands.registry,
    })`);
    t.eq(
      'unknown island names are reported instead of silently skipped',
      state.errors,
      ['ghost-island: island is not registered'],
    );
    t.eq('unknown island names are never marked as mounted', state.mounted.includes('ghost-island'), false);
    t.eq('unknown island names are not added to the registry', state.registry.includes('ghost-island'), false);
    t.eq('immediate islands after an unknown manifest entry still mount', state.mounted.includes('toc') && state.mounted.includes('nav'), true);
    t.eq(
      'later islands still mount after an unknown manifest entry',
      await page.waitFor(`window.__miradorIslands.mounted.includes('export')`, 4000),
      true,
    );
  });

  // Missing root: a manifest entry whose mount marker is absent must be
  // skipped with a diagnostic, not silently attached to document.body.
  await withPage(ctx.browser, async (page) => {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: MISSING_ROOT_FETCH_SOURCE });
    await page.goto(`${server.url}/doc-plain.md`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 8000);
    const state = await page.evaluate(`({
      errors: window.__miradorIslands.errors,
      mounted: window.__miradorIslands.mounted,
      islands: (document.body.dataset.islands || '').split(/\\s+/).filter(Boolean),
    })`);
    t.eq(
      'missing island root is reported instead of falling back to document.body',
      state.errors,
      ['dirrows: island root is missing'],
    );
    t.eq('an island with a missing root is not marked as mounted', state.mounted.includes('dirrows'), false);
    t.eq(
      'later islands still mount after a missing-root island',
      ['toc', 'nav', 'export'].every((name) => state.mounted.includes(name)),
      true,
    );
    t.eq(
      'the manifest still lists the skipped island for diagnostics',
      state.islands.includes('dirrows'),
      true,
    );
  });
}

export async function lazyIslandScheduling(t, ctx, server) {
  // Idle islands are deferred until the idle callback runs.
  await withPage(ctx.browser, async (page) => {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: IDLE_PROBE_SOURCE });
    await page.goto(`${server.url}/doc-plain.md`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 8000);
    const before = await page.evaluate(`({
      mounted: window.__miradorIslands.mounted,
      idle: window.__idleCallbacks.map((entry) => entry.options),
    })`);
    t.eq(
      'document page waits for idle callbacks before mounting code/linetarget',
      ['code', 'linetarget'].map((name) => before.mounted.includes(name)),
      [false, false],
    );
    t.eq(
      'idle islands are registered with the shared 1000ms timeout',
      before.idle.filter((options) => options && options.timeout === 1000).length >= 2,
      true,
    );
    t.eq(
      'primary export and TOC islands mount before idle work',
      before.mounted.includes('export') && before.mounted.includes('toc'),
      true,
    );

    await page.evaluate(`window.__idleCallbacks
      .filter((entry) => entry.options && entry.options.timeout === 1000)
      .forEach((entry) => entry.callback({ didTimeout: false, timeRemaining: () => 50 }))`);
    t.eq(
      'idle callback mounts code/linetarget',
      await page.waitFor(
        `['code', 'linetarget'].every((name) => window.__miradorIslands.mounted.includes(name))`,
        3000,
      ),
      true,
    );
    t.eq('idle mounts leave no island errors', await page.evaluate(`window.__miradorIslands.errors`), []);
  });

  // Route changes cancel pending idle work from the previous page.
  await withPage(ctx.browser, async (page) => {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: IDLE_PROBE_SOURCE });
    await page.goto(`${server.url}/doc-plain.md`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 8000);
    await page.evaluate(`window.__miradorShell.navigate('/code.rs', 'generic')`);
    await page.waitFor(
      `location.pathname === '/code.rs' && document.documentElement.dataset.appReady === '1' && window.__miradorIslands?.mounted.includes('source')`,
      8000,
    );
    // Invoke every recorded 1000ms callback, including the ones the runtime
    // cancelled, so the stale-generation guard itself is exercised.
    await page.evaluate(`window.__idleCallbacks
      .filter((entry) => entry.options && entry.options.timeout === 1000)
      .forEach((entry) => entry.callback({ didTimeout: false, timeRemaining: () => 50 }))`);
    await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 0))`);
    const after = await page.evaluate(`({
      mounted: window.__miradorIslands.mounted,
      errors: window.__miradorIslands.errors,
      idle: window.__idleCallbacks
        .filter((entry) => entry.options && entry.options.timeout === 1000)
        .map((entry) => entry.cancelled),
      totop: document.querySelectorAll('.totop').length,
      hosts: document.querySelectorAll('.media-viewer-host').length,
    })`);
    t.eq(
      'route change cancels every pending idle island callback',
      after.idle.length >= 2 && after.idle.every(Boolean),
      true,
    );
    t.eq(
      'stale idle callbacks never mount the previous page islands',
      ['code', 'linetarget', 'export'].map((name) => after.mounted.includes(name)),
      [false, false, false],
    );
    t.eq('stale idle callbacks leave no island errors', after.errors, []);
    t.eq('immediate source island mounts on the new page', after.mounted.includes('source'), true);
    t.eq('singleton/global services stay single-instance across a route change', [after.totop, after.hosts], [1, 1]);
  });

  // Visible islands wait for intersection; later immediate islands still mount.
  await withPage(ctx.browser, async (page) => {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: VISIBLE_PROBE_SOURCE });
    await page.goto(`${server.url}/code.rs`);
    await page.waitFor(`document.documentElement.dataset.appReady === '1'`, 8000);
    const before = await page.evaluate(`({
      mounted: window.__miradorIslands.mounted,
      observers: window.__ioInstances.map((observer) => ({
        rootMargin: observer.options && observer.options.rootMargin,
        targets: observer.targets.map((target) => target.className || target.tagName),
      })),
    })`);
    t.eq('visible source island is not mounted before intersection', before.mounted.includes('source'), false);
    t.eq('immediate minimap island mounts while source waits for intersection', before.mounted.includes('minimap'), true);
    const visibleIndex = before.observers.findIndex((observer) =>
      observer.targets.some((target) => String(target).includes('source-wrap')),
    );
    t.eq(
      'visible island uses the shared 1200px root margin',
      visibleIndex >= 0 && before.observers[visibleIndex].rootMargin === '1200px 0px',
      true,
    );
    await page.evaluate(`(() => {
      const observer = window.__ioInstances.find((item) => item.targets.some((target) => String(target.className || '').includes('source-wrap')));
      observer.callback([{ isIntersecting: true, target: observer.targets[0] }], observer);
    })()`);
    t.eq(
      'intersection mounts the visible source island',
      await page.waitFor(`window.__miradorIslands.mounted.includes('source')`, 3000),
      true,
    );
    t.eq('visible island leaves no errors', await page.evaluate(`window.__miradorIslands.errors`), []);
  });
}
