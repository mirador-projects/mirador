// Browser streaming probe for BRW-10/11/12 integration tests.
//
// The probe replaces window.fetch for /_search only. It issues the real
// request, receives the real NDJSON response body and re-chunks the byte
// stream at newline boundaries without ever rewriting bytes or events. The
// only control it adds is delivery timing (pause/release streamed lines) and,
// for failure tests, terminating the stream after real hits (or appending the
// real protocol error event). It also records fetch calls, signal aborts and
// reader cancellations so tests can observe stream interruption.

export const PROBE_SCRIPT = String.raw`(() => {
  if (window.__searchProbe) return;
  const orig = window.fetch.bind(window);
  const SNAPSHOT_KEY = '__searchProbe_snapshot';
  const probe = {
    calls: [],
    streams: [],
    aborts: 0,
    cancels: 0,
    config: { holdAfterHits: null, failAfterHits: 0, failMode: null, reject: false, delayMs: 0 },
    setConfig(next) { Object.assign(this.config, next); },
    resetConfig() { this.config = { holdAfterHits: null, failAfterHits: 0, failMode: null, reject: false, delayMs: 0 }; },
    releaseAll() { for (const s of this.streams) s.release(); },
    releaseHits(index, hits) { const s = this.streams[index]; if (s) s.allowHits(hits); },
    clearLog() {
      this.calls = [];
      this.streams = [];
      this.aborts = 0;
      this.cancels = 0;
      try { sessionStorage.removeItem(SNAPSHOT_KEY); } catch (e) {}
    },
    snapshot() {
      return {
        calls: this.calls.map((c) => ({ index: c.index, url: c.url, q: c.q, scope: c.scope, status: c.status, aborted: c.aborted, streamIndex: c.streamIndex === undefined ? null : c.streamIndex })),
        streams: this.streams.map((s) => s.snapshot()),
        aborts: this.aborts,
        cancels: this.cancels,
      };
    },
  };
  const persist = () => {
    try { sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(probe.snapshot())); } catch (e) {}
  };
  const ERROR_LINE = '{"type":"error","error":"search_failed"}' + String.fromCharCode(10);
  const typeOfLine = (bytes) => {
    try {
      const text = new TextDecoder().decode(bytes);
      const parsed = JSON.parse(text);
      return parsed && typeof parsed.type === 'string' ? parsed.type : '';
    } catch (e) { return ''; }
  };

  function createStream(response, call, cfg) {
    const reader = response.body.getReader();
    const index = probe.streams.length;
    let buffer = new Uint8Array(0);
    const queue = [];
    let realDone = false;
    let canceled = false;
    let aborted = false;
    let held = false;
    let holdAt = cfg.holdAfterHits === null || cfg.holdAfterHits === undefined ? null : cfg.holdAfterHits;
    let hitsDelivered = 0;
    let linesDelivered = 0;
    let pendingFail = null;
    let finished = false;
    let failAt = cfg.failAfterHits || 0;
    let failMode = cfg.failMode || null;
    let waiters = [];
    let cancelPromise = null;
    const wake = () => { const list = waiters; waiters = []; for (const fn of list) fn(); };
    const wait = () => new Promise((resolve) => waiters.push(resolve));
    const cancelReal = () => { if (cancelPromise === null) cancelPromise = reader.cancel().catch(() => {}); };
    const s = {
      index: index,
      url: call.url,
      q: call.q,
      scope: call.scope,
      stream: null,
      get hitsDelivered() { return hitsDelivered; },
      get linesDelivered() { return linesDelivered; },
      get held() { return held; },
      get aborted() { return aborted; },
      get cancelled() { return canceled; },
      get finished() { return finished; },
      allowHits(n) { if (holdAt === null) return; holdAt = hitsDelivered + n; held = false; wake(); persist(); },
      release() { holdAt = null; held = false; wake(); persist(); },
      abort() {
        if (aborted) return;
        aborted = true;
        held = false;
        wake();
        cancelReal();
        persist();
      },
      snapshot() {
        return { index: index, url: call.url, q: call.q, scope: call.scope, hitsDelivered: hitsDelivered, linesDelivered: linesDelivered, held: held, holdAt: holdAt, aborted: aborted, cancelled: canceled, finished: finished };
      },
    };
    const append = (value) => {
      const merged = new Uint8Array(buffer.length + value.length);
      merged.set(buffer, 0);
      merged.set(value, buffer.length);
      buffer = merged;
      let start = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        if (buffer[i] === 10) {
          queue.push(buffer.slice(start, i + 1));
          start = i + 1;
        }
      }
      if (start > 0) buffer = buffer.slice(start);
    };
    const nextLine = async () => {
      while (queue.length === 0) {
        if (aborted || canceled || realDone) return null;
        let result;
        try { result = await reader.read(); } catch (e) { return null; }
        if (result.done) { realDone = true; break; }
        append(result.value);
      }
      return queue.length ? queue.shift() : null;
    };
    s.stream = new ReadableStream({
      async pull(ctrl) {
        for (;;) {
          if (aborted || canceled) {
            try { ctrl.close(); } catch (e) {}
            return;
          }
          if (pendingFail !== null) {
            const mode = pendingFail;
            pendingFail = null;
            finished = true;
            if (mode === 'errorEvent') {
              try { ctrl.enqueue(new TextEncoder().encode(ERROR_LINE)); } catch (e) {}
              try { ctrl.close(); } catch (e) {}
            } else if (mode === 'network') {
              try { ctrl.error(new TypeError('search probe network failure')); } catch (e) {}
            } else {
              try { ctrl.close(); } catch (e) {}
            }
            persist();
            return;
          }
          if (held) { await wait(); continue; }
          if (holdAt !== null && hitsDelivered >= holdAt) { held = true; persist(); continue; }
          const line = await nextLine();
          if (line === null) {
            if (!aborted && !canceled) finished = true;
            try { ctrl.close(); } catch (e) {}
            persist();
            return;
          }
          try { ctrl.enqueue(line); } catch (e) { return; }
          linesDelivered += 1;
          const type = typeOfLine(line);
          if (type === 'hit') {
            hitsDelivered += 1;
            if (failMode && failAt > 0 && hitsDelivered >= failAt) pendingFail = failMode;
          }
          if (type === 'done') finished = true;
          if (holdAt !== null && hitsDelivered >= holdAt && pendingFail === null) held = true;
          persist();
          return;
        }
      },
      cancel() {
        canceled = true;
        probe.cancels += 1;
        held = false;
        wake();
        cancelReal();
        persist();
      },
    });
    probe.streams.push(s);
    return s;
  }

  window.fetch = function(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : String(input));
    if (!url.includes('_search')) return orig(input, init);
    let parsed;
    try { parsed = new URL(url, location.href); } catch (e) { return orig(input, init); }
    const cfg = {
      holdAfterHits: probe.config.holdAfterHits,
      failAfterHits: probe.config.failAfterHits,
      failMode: probe.config.failMode,
      reject: probe.config.reject,
      delayMs: probe.config.delayMs,
    };
    const call = {
      index: probe.calls.length,
      url: url,
      q: parsed.searchParams.get('q'),
      scope: parsed.searchParams.get('scope'),
      status: 0,
      aborted: false,
      stream: null,
      streamIndex: undefined,
      onAbort: null,
      delayMs: cfg.delayMs,
    };
    probe.calls.push(call);
    const signal = init && init.signal ? init.signal : null;
    const onCallAbort = () => {
      if (call.aborted) return;
      call.aborted = true;
      probe.aborts += 1;
      if (call.stream) call.stream.abort();
      if (call.onAbort) { const fn = call.onAbort; call.onAbort = null; fn(); }
      persist();
    };
    if (signal) {
      if (signal.aborted) onCallAbort();
      else signal.addEventListener('abort', onCallAbort, { once: true });
    }
    persist();
    const start = () => {
      if (call.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
      if (cfg.reject) return Promise.reject(new TypeError('search probe offline'));
      return orig(input, init).then((response) => {
        call.status = response.status;
        if (call.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!response.ok || response.body === null) { persist(); return response; }
        const stream = createStream(response, call, cfg);
        call.stream = stream;
        call.streamIndex = stream.index;
        persist();
        return new Response(stream.stream, { status: response.status, statusText: response.statusText, headers: response.headers });
      });
    };
    if (cfg.delayMs <= 0) return start();
    return new Promise((resolve) => {
      const timer = setTimeout(() => { call.onAbort = null; resolve(); }, cfg.delayMs);
      call.onAbort = () => { clearTimeout(timer); resolve(); };
    }).then(() => {
      if (call.aborted) throw new DOMException('Aborted', 'AbortError');
      return start();
    });
  };
  window.__searchProbe = probe;
})();`;

const PROBE_READ = "(() => { const p = window.__searchProbe; if (p) return p.snapshot(); try { const raw = sessionStorage.getItem('__searchProbe_snapshot'); return raw ? JSON.parse(raw) : null; } catch (e) { return null; } })()";

export async function installSearchProbe(page, { reset = true } = {}) {
  await page.evaluate(PROBE_SCRIPT);
  if (reset) await page.evaluate('window.__searchProbe.clearLog()');
}

export async function clearSearchProbe(page) {
  await page.evaluate('window.__searchProbe.clearLog()');
}

export async function setProbeConfig(page, config) {
  await page.evaluate(`window.__searchProbe.setConfig(${JSON.stringify(config)})`);
}

export async function resetProbeConfig(page) {
  await page.evaluate('window.__searchProbe.resetConfig()');
}

export async function releaseProbeAll(page) {
  await page.evaluate('window.__searchProbe.releaseAll()');
}

export async function releaseProbeHits(page, streamIndex, hits) {
  await page.evaluate(`window.__searchProbe.releaseHits(${streamIndex}, ${hits})`);
}

export async function readSearchProbe(page) {
  return page.evaluate(PROBE_READ);
}

export async function realClick(page, selector, index = 0) {
  const point = await page.evaluate(`(() => { const nodes = document.querySelectorAll(${JSON.stringify(selector)}); const el = nodes[${index}]; if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!point) throw new Error(`missing ${selector}[${index}]`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  return point;
}

export async function sendKey(page, key, code, vk, modifiers = 0) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
}

export const pressEscape = (page) => sendKey(page, 'Escape', 'Escape', 27);

export async function pressEnter(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

export async function typeSearchQuery(page, value) {
  await page.evaluate(`(() => { const input = document.getElementById('gs-input'); if (!input) throw new Error('search input missing'); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
}

export const overlayOpen = (page) => page.waitFor("Boolean(document.querySelector('[data-gs-overlay]'))", 2000);
export const overlayClosed = (page) => page.waitFor("!document.querySelector('[data-gs-overlay]')", 2000);
export const resultsStateIs = (page, state, timeout = 5000) => page.waitFor(`document.querySelector('.gs-results')?.dataset.state === ${JSON.stringify(state)}`, timeout);

/** DOM snapshot for the flat windowed results (content + name scopes). */
export const SEARCH_SNAPSHOT = `(() => {
  const results = document.querySelector('.gs-results');
  const body = document.querySelector('.gs-body');
  const list = document.querySelector('.gs-list');
  const wrap = document.querySelector('.gs-more-wrap');
  const foot = document.querySelector('.gs-foot');
  const status = document.querySelector('[data-gs-more-status]');
  const retry = document.querySelector('[data-gs-more-retry]');
  const input = document.getElementById('gs-input');
  const rowH = list ? Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')) || 0 : 0;
  const rows = Array.from(document.querySelectorAll('.gs-list [role=option]'));
  const selected = document.querySelector('.gs-list [aria-selected="true"]');
  return {
    state: results?.dataset.state ?? null,
    summary: document.querySelector('.gs-summary')?.textContent ?? null,
    dialog: document.querySelector('.gs-dialog') ? Math.round(document.querySelector('.gs-dialog').getBoundingClientRect().height) : -1,
    stateText: document.querySelector('.gs-state-text')?.textContent ?? null,
    value: input?.value ?? null,
    activeTab: document.querySelector('.gs-tab.is-active')?.textContent ?? '',
    focus: document.activeElement?.id || '',
    inputMaxlength: input?.getAttribute('maxlength'),
    inputAriaExpanded: input?.getAttribute('aria-expanded'),
    rowH,
    listHeight: list ? Math.round(list.getBoundingClientRect().height) : -1,
    listInlineHeight: list?.style.height ?? '',
    scrollTop: body ? Math.round(body.scrollTop) : -1,
    scrollHeight: body ? Math.round(body.scrollHeight) : -1,
    clientHeight: body ? Math.round(body.clientHeight) : -1,
    rowIds: rows.map((r) => r.id),
    rowCount: rows.length,
    optionCount: document.querySelectorAll('[role=option]').length,
    flatRows: document.querySelectorAll('.gs-flat-row').length,
    nameRows: document.querySelectorAll('.gs-name-row').length,
    fileRows: document.querySelectorAll('.gs-name-row.gs-file').length,
    dirRows: document.querySelectorAll('.gs-name-row.gs-dir').length,
    groups: document.querySelectorAll('.gs-group').length,
    sections: document.querySelectorAll('.gs-section').length,
    lines: document.querySelectorAll('.gs-line').length,
    expands: document.querySelectorAll('[data-gs-expand]').length,
    caps: document.querySelectorAll('[data-gs-cap]').length,
    extras: document.querySelectorAll('[data-gs-extra]').length,
    selectedId: selected?.id || '',
    selectedLabel: selected?.getAttribute('aria-label') || '',
    selectedTop: selected ? selected.style.top : null,
    active: input?.getAttribute('aria-activedescendant') || '',
    wrapHidden: wrap ? wrap.hidden : null,
    wrapTop: wrap ? +wrap.getBoundingClientRect().top.toFixed(2) : null,
    wrapBottom: wrap ? +wrap.getBoundingClientRect().bottom.toFixed(2) : null,
    wrapLeft: wrap ? +wrap.getBoundingClientRect().left.toFixed(2) : null,
    wrapRight: wrap ? +wrap.getBoundingClientRect().right.toFixed(2) : null,
    wrapInBody: Boolean(body && wrap && body.contains(wrap)),
    bodyBeforeWrap: Boolean(body && wrap && (body.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_FOLLOWING)),
    wrapBeforeFoot: Boolean(wrap && foot && (wrap.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING)),
    footHidden: foot ? foot.hidden : null,
    footText: foot?.textContent ?? '',
    statusText: status?.textContent ?? '',
    statusHidden: status ? status.hidden : null,
    statusErrorIcon: Boolean(status?.querySelector('.gs-more-icon')),
    retryHidden: retry ? retry.hidden : null,
    retryText: retry?.textContent ?? '',
    spinner: Boolean(wrap?.querySelector('.gs-spinner')),
    busy: body?.getAttribute('aria-busy') || '',
    wholeLoading: Boolean(document.querySelector('.gs-state-loading')),
    stateCount: document.querySelectorAll('.gs-state').length,
    noResults: Boolean(document.querySelector('.gs-state-no-results')),
    failureBlock: Boolean(document.querySelector('.gs-state-error')),
    bodyRetry: Boolean(document.querySelector('[data-gs-retry]')),
    visibleButtons: Array.from(document.querySelectorAll('.gs-results button')).filter((b) => !b.hidden && !b.closest('[hidden]') && b.offsetParent !== null).map((b) => b.textContent),
    hasContinueButton: Array.from(document.querySelectorAll('button')).some((b) => (b.textContent || '').includes('继续')),
    hasStopButton: Array.from(document.querySelectorAll('button')).some((b) => (b.textContent || '').includes('停止')),
    overflowAnchorBody: body ? getComputedStyle(body).overflowAnchor : '',
    overflowAnchorList: list ? getComputedStyle(list).overflowAnchor : '',
    listPosition: list ? getComputedStyle(list).position : '',
    bodyOverflowY: body ? getComputedStyle(body).overflowY : '',
    inputPlaceholder: input?.getAttribute('placeholder') ?? '',
    inputLabel: input?.getAttribute('aria-label') ?? '',
    searchTextButton: Boolean(document.querySelector('.gs-submit-text')),
    searchTextLabel: document.querySelector('.gs-submit-text')?.textContent ?? null,
    searchTextClass: document.querySelector('.gs-submit-text')?.className ?? null,
    searchTextTag: document.querySelector('.gs-submit-text')?.tagName ?? null,
    searchTextType: document.querySelector('.gs-submit-text')?.getAttribute('type') ?? null,
    searchTextData: document.querySelector('.gs-submit-text')?.hasAttribute('data-gs-submit-text') ?? false,
    searchTextInField: Boolean(document.querySelector('.gs-field > .gs-submit-text')),
    searchTextAfterInput: (() => { const i = document.getElementById('gs-input'); const b = document.querySelector('.gs-submit-text'); return Boolean(i && b && (i.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); })(),
    fieldFirstChildClass: document.querySelector('.gs-field')?.firstElementChild?.className ?? null,
    fieldChildren: Array.from(document.querySelector('.gs-field')?.children ?? []).map((el) => el.id || el.className),
    ariaActiveDescendant: input?.getAttribute('aria-activedescendant') ?? null,
  };
})()`;

/** Snapshot of the rendered window rows (content flat rows and name rows). */
export const ROWS_SNAPSHOT = `(() => Array.from(document.querySelectorAll('.gs-list [role=option]')).map((row) => {
  const rect = row.getBoundingClientRect();
  const snippet = row.querySelector('.gs-snippet');
  return {
    id: row.id,
    label: row.getAttribute('aria-label'),
    title: row.getAttribute('title'),
    href: row.getAttribute('href'),
    className: row.className,
    selected: row.getAttribute('aria-selected'),
    top: row.style.top,
    rectTop: +rect.top.toFixed(2),
    height: +rect.height.toFixed(2),
    snippetText: snippet ? snippet.textContent : null,
    snippetMarkup: snippet ? Array.from(snippet.childNodes).map((node) => (node.nodeType === 3 ? node.textContent : '<mark>' + node.textContent + '</mark>')).join('') : null,
    marks: snippet ? Array.from(snippet.querySelectorAll('mark')).map((mark) => mark.textContent) : [],
    fileName: row.querySelector('.gs-file-name')?.textContent ?? null,
    lineNumber: row.querySelector('.gs-line-number')?.textContent ?? null,
    pathText: row.querySelector('.gs-file-path')?.textContent ?? null,
    pathMarks: row.querySelector('.gs-file-path') ? Array.from(row.querySelectorAll('.gs-file-path mark')).map((mark) => mark.textContent) : [],
    icon: row.querySelector('.gs-file-icon')?.getAttribute('data-icon') ?? null,
    dataGsPath: row.getAttribute('data-gs-path'),
    children: Array.from(row.children).map((child) => child.className),
  };
}))()`;

/**
 * Compare the rendered window with the contract formula: the viewport slice
 * [floor(scrollTop/rowH)-6, ceil((scrollTop+clientHeight)/rowH)+6) only (there
 * is no selected row). total and rowH come from the list's height and CSS
 * variable. A stray aria-selected row or active descendant is surfaced for
 * assertions instead of being folded into the expected window.
 */
export const WINDOW_CHECK = `(() => {
  const body = document.querySelector('.gs-body');
  const list = document.querySelector('.gs-list');
  if (!body || !list) return null;
  const rowH = Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')) || 0;
  const total = rowH > 0 ? Math.round(list.getBoundingClientRect().height / rowH) : 0;
  const rows = Array.from(list.querySelectorAll('[role=option]'));
  const actual = rows.map((row) => Number(row.id.replace('gs-opt-', '')) - 1);
  const selectedNode = rows.find((row) => row.getAttribute('aria-selected') === 'true');
  const selectedIndex = selectedNode ? Number(selectedNode.id.replace('gs-opt-', '')) - 1 : -1;
  const scrollTop = body.scrollTop;
  const height = body.clientHeight;
  const start = Math.max(0, Math.floor(scrollTop / rowH) - 6);
  const end = Math.min(total, Math.ceil((scrollTop + height) / rowH) + 6);
  const expected = [];
  for (let index = start; index < end; index += 1) expected.push(index);
  return {
    rowH,
    total,
    actual,
    expected,
    selectedIndex,
    selectedOutside: false,
    scrollTop,
    height,
    listHeight: +list.getBoundingClientRect().height.toFixed(2),
    inlineHeight: list.style.height,
    matches: JSON.stringify(actual) === JSON.stringify(expected),
    ascending: actual.every((value, index) => index === 0 || value > actual[index - 1]),
    selectedInDom: selectedIndex >= 0 && actual.includes(selectedIndex),
    hasSelectedRow: rows.some((row) => row.getAttribute('aria-selected') === 'true'),
    activeDescendant: document.getElementById('gs-input')?.getAttribute('aria-activedescendant') || '',
    count: actual.length,
    min: actual.length ? actual[0] : -1,
    max: actual.length ? actual[actual.length - 1] : -1,
  };
})()`;

/** Dialog geometry/state shared by layout, responsive and fixed-height scenarios. */
export const DIALOG_METRICS = `(() => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
  };
  const list = document.querySelector('.gs-list');
  const body = document.querySelector('.gs-body');
  const results = document.querySelector('.gs-results');
  const rowH = list ? Number.parseFloat(getComputedStyle(list).getPropertyValue('--gs-flat-row-h')) || 0 : 0;
  const foot = document.querySelector('.gs-foot');
  return {
    dialog: rect(document.querySelector('.gs-dialog')),
    overlay: rect(document.querySelector('.gs-overlay')),
    state: results?.dataset.state ?? null,
    rowH,
    rowCount: document.querySelectorAll('.gs-list [role=option]').length,
    moreHidden: document.querySelector('.gs-more-wrap')?.hidden ?? null,
    bodyClient: body ? Math.round(body.clientHeight) : null,
    bodyScroll: body ? Math.round(body.scrollHeight) : null,
    visibleRows: body && rowH > 0 ? body.clientHeight / rowH : null,
    footDisplay: foot ? getComputedStyle(foot).display : null,
    minHeightStyle: results?.style.minHeight ?? '',
    close: rect(document.querySelector('[data-gs-close]')),
    submit: rect(document.querySelector('.gs-submit-text')),
    tabHeights: Array.from(document.querySelectorAll('.gs-tab')).map((b) => Math.round(b.getBoundingClientRect().height)),
    retry: rect(document.querySelector('[data-gs-retry]')),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
  };
})()`;
export const dialogMetrics = (page) => page.evaluate(DIALOG_METRICS);

export const viewSnapshot = (page) => page.evaluate(SEARCH_SNAPSHOT);
export const rowsSnapshot = (page) => page.evaluate(ROWS_SNAPSHOT);
export const windowCheck = (page) => page.evaluate(WINDOW_CHECK);


const SETTLE_FRAMES = 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))';
export async function settleFrames(page) {
  await page.evaluate(SETTLE_FRAMES);
}
/** Wait until the dialog pop-in animation has finished so layout rects are untransformed. */
export async function waitDialogSettled(page, timeout = 3000) {
  await page.waitFor(`(() => { const d = document.querySelector('.gs-dialog'); if (!d) return true; const anims = d.getAnimations ? d.getAnimations() : []; return anims.every((a) => a.playState === 'finished' || a.playState === 'idle'); })()`, timeout);
  await settleFrames(page);
}
/** Wait until the rendered window matches the viewport ±6 formula. */
export async function waitWindowStable(page, timeout = 3000) {
  return page.waitFor(`(() => { const check = ${WINDOW_CHECK}; return Boolean(check) && check.matches === true; })()`, timeout);
}

/** Focus the combobox, then press Enter (explicit search submit). */
export async function submitSearchEnter(page) {
  await page.evaluate(`document.getElementById('gs-input')?.focus()`);
  await pressEnter(page);
}

/** Type a draft query and submit it with Enter. */
export async function searchWithEnter(page, value) {
  await typeSearchQuery(page, value);
  await submitSearchEnter(page);
}

/** Click the visible 搜索 text button without changing the input draft. */
export async function clickSearchTextButton(page) {
  await realClick(page, '.gs-submit-text');
}

/** Type a draft query and submit it by clicking the visible 搜索 text button. */
export async function searchWithTextButton(page, value) {
  await typeSearchQuery(page, value);
  await clickSearchTextButton(page);
}
