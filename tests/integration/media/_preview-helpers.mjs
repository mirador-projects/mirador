// Shared helpers for the media preview integration scenarios (MED-01..03).
//
// All browser interactions go through CDP input events (mouse, wheel, touch,
// keyboard) so the real event path, hit testing and browser defaults are
// exercised. Navigation waits use a per-document token so a slow navigation
// can never be mistaken for the previous page still being ready.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep } from '../../support/harness.mjs';

export const VIEWPORT = { width: 1280, height: 800 };

export const near = (actual, expected, tolerance = 1) => Math.abs(actual - expected) <= tolerance;

/** Poll an expression from Node, returning whether it became true in time. */
export async function waitUntil(page, expression, { timeout = 5000, interval = 35 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(`Boolean(${expression})`)) return true;
    } catch { /* transient DOM/navigation */ }
    await sleep(interval);
  }
  return false;
}

/**
 * Wait for one macrotask so input/click handlers and their microtasks/DOM
 * updates have run. Use this instead of a fixed sleep when the next assertion
 * checks that an action had no effect. Deliberately avoids rAF: closing a modal
 * dialog can background a headless page, where animation frames may not fire.
 */
export async function settle(page) {
  await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 0))`);
}

/**
 * Record an environment-conditional skip in the log without changing the
 * runner API. The paired `t(..., true)` keeps the scenario's assertion count
 * stable, while this line makes the skipped coverage searchable as `SKIP`.
 */
export function skipNote(label, reason) {
  console.log(`  \x1b[33mSKIP\x1b[0m ${label}: ${reason}`);
}

/** Install a marker on the current document so a reload/navigation can be detected. */
export async function markDocument(page) {
  try {
    await page.evaluate('window.__mediaNavToken = 1');
  } catch { /* about:blank or cross-origin */ }
}

/** Navigate and wait for the new document (token gone, pathname matches, complete). */
export async function navigate(page, url, expectedPath, timeout = 10000) {
  await markDocument(page);
  await page.goto(url);
  const ok = await page.waitFor(
    `!window.__mediaNavToken && location.pathname === ${JSON.stringify(expectedPath)} && document.readyState === 'complete'`,
    timeout,
  );
  if (!ok) {
    const where = await page.evaluate('location.pathname').catch(() => '?');
    throw new Error(`navigation never committed: ${url} (at ${where})`);
  }
}

/** Reload the current page and wait for the fresh document. */
export async function reload(page, expectedPath, timeout = 10000) {
  await markDocument(page);
  await page.reload();
  const ok = await page.waitFor(
    `!window.__mediaNavToken && location.pathname === ${JSON.stringify(expectedPath)} && document.readyState === 'complete'`,
    timeout,
  );
  if (!ok) throw new Error(`reload never committed: ${expectedPath}`);
}

/** Wait for the document to finish rendering and the global media viewer host to exist. */
export async function waitMediaMounted(page, timeout = 8000) {
  const bootstrap = await page.waitFor(
    `document.documentElement.dataset.islandsReady === 'ready' && !!window.__miradorIslands && !!document.querySelector('.media-viewer-host')`,
    timeout,
  );
  if (!bootstrap) {
    const diag = await page.evaluate(
      'JSON.stringify({ islands: window.__miradorIslands || null, host: !!document.querySelector(".media-viewer-host"), ready: document.documentElement.dataset.islandsReady || null })',
    ).catch(() => 'unavailable');
    throw new Error(`global media viewer host did not mount: ${diag}`);
  }
  return bootstrap;
}

/** Wait for the preview dialog to be open. */
export async function waitOpen(page, timeout = 4000) {
  return page.waitFor(`document.querySelector('dialog.media-viewer')?.open === true`, timeout);
}

/** Wait for the preview dialog to be closed. */
export async function waitClosed(page, timeout = 4000) {
  return page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, timeout);
}

/** Wait until open entry animations have finished (or none are running). */
export async function waitSettled(page, timeout = 4000) {
  return page.waitFor(
    `(() => { const d = document.querySelector('dialog.media-viewer'); if (!d || !d.open) return false; return d.getAnimations({ subtree: true }).every((a) => a.playState === 'finished' || a.playState === 'idle'); })()`,
    timeout,
  );
}

/** Scroll an element into view, then return its centre and box. */
export async function rectOf(page, selector, index = 0) {
  return page.evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    return {
      x: r.left + r.width / 2, y: r.top + r.height / 2,
      left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      width: r.width, height: r.height,
    };
  })()`);
}

/**
 * Keep the target in the foreground. Closing a modal <dialog> in headless
 * Chrome leaves the page backgrounded; the next real mouse move then stalls
 * ~5s and media metadata loading is throttled. bringToFront restores normal
 * input latency without changing page state.
 */
export async function focusPage(page) {
  try { await page.send('Page.bringToFront'); } catch { /* target already gone */ }
}

/** Dispatch a real mouse click at page coordinates. */
export async function clickPoint(page, x, y, { button = 'left', modifiers = 0, clickCount = 1 } = {}) {
  await focusPage(page);
  const buttons = button === 'left' ? 1 : 0;
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount, modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount, modifiers });
  await sleep(60);
}

/** Real pointer click on the centre of a selector (scrolled into view first). */
export async function realClick(page, selector, index = 0) {
  const box = await rectOf(page, selector, index);
  if (!box) throw new Error(`realClick: missing ${selector}[${index}]`);
  await clickPoint(page, box.x, box.y);
  return box;
}

/** Real pointer click on a row area (selector inside the row, e.g. icon/meta). */
export async function clickInRow(page, src, part) {
  return realClick(page, `.dir-row[data-media-src=${JSON.stringify(src)}] ${part}`);
}

/** Click a row's filename link for a media source. */
export async function openRow(page, src) {
  await clickInRow(page, src, 'a.nm');
  const opened = await waitOpen(page);
  if (!opened) throw new Error(`viewer did not open for ${src}`);
}

/** Open a row via the top padding of the row (blank strip, target = .dir-row). */
export async function openRowBlank(page, src) {
  const box = await rectOf(page, `.dir-row[data-media-src=${JSON.stringify(src)}]`);
  if (!box) throw new Error(`openRowBlank: missing row ${src}`);
  await clickPoint(page, box.left + box.width / 2, box.top + 3);
  const opened = await waitOpen(page);
  if (!opened) throw new Error(`blank row click did not open ${src}`);
}

/** Point inside the dialog viewport backdrop, outside the centred panel. */
export async function backdropPoint(page) {
  return page.evaluate(`(() => {
    const d = document.querySelector('dialog.media-viewer');
    const r = d.getBoundingClientRect();
    const candidates = [[4, 4], [innerWidth - 4, 4], [4, innerHeight - 4], [innerWidth - 4, innerHeight - 4]];
    for (const [x, y] of candidates) {
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return { x, y };
    }
    return { x: 2, y: 2 };
  })()`);
}

/** Click the dialog backdrop (outside the panel) with the real mouse. */
export async function clickBackdrop(page) {
  const point = await backdropPoint(page);
  await clickPoint(page, point.x, point.y);
  return point;
}

/** Press Escape through real CDP key events. */
export async function pressEscape(page) {
  await pressKey(page, 'Escape', 'Escape', 27);
}

const KEY_CODES = {
  Escape: ['Escape', 27],
  Tab: ['Tab', 9],
  PageUp: ['PageUp', 33],
  PageDown: ['PageDown', 34],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 39],
  ArrowUp: ['ArrowUp', 38],
  ArrowDown: ['ArrowDown', 40],
  ' ': ['Space', 32],
  '=': ['Equal', 187],
  '+': ['Equal', 187],
  '-': ['Minus', 189],
  '0': ['Digit0', 48],
  '1': ['Digit1', 49],
  r: ['KeyR', 82],
  R: ['KeyR', 82],
  w: ['KeyW', 87],
  W: ['KeyW', 87],
  f: ['KeyF', 70],
  F: ['KeyF', 70],
};

/** Dispatch a real keydown/keyup pair (supports Shift and Space text). */
export async function pressKey(page, key, code, vk, { shift = false } = {}) {
  await focusPage(page);
  const [defaultCode, defaultVk] = KEY_CODES[key] || [code || key, vk || 0];
  const resolvedCode = code || defaultCode;
  const resolvedVk = vk || defaultVk;
  const modifiers = shift ? 8 : 0;
  const isSpace = key === ' ';
  const down = {
    type: isSpace ? 'keyDown' : 'rawKeyDown',
    key,
    code: resolvedCode,
    windowsVirtualKeyCode: resolvedVk,
    nativeVirtualKeyCode: resolvedVk,
    modifiers,
  };
  if (isSpace) down.text = ' ';
  await page.send('Input.dispatchKeyEvent', down);
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code: resolvedCode,
    windowsVirtualKeyCode: resolvedVk,
    nativeVirtualKeyCode: resolvedVk,
    modifiers,
  });
  await sleep(40);
}

export async function pressSpace(page) {
  await pressKey(page, ' ', 'Space', 32);
}

/** Move the mouse pointer without clicking. */
export async function moveMouse(page, x, y) {
  await focusPage(page);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
}

/** Real mouse drag from (x1,y1) to (x2,y2), optionally checking mid-drag state. */
export async function dragMouse(page, x1, y1, x2, y2, { onMove } = {}) {
  await moveMouse(page, x1, y1);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, button: 'left', buttons: 1 });
  let moved;
  if (onMove) moved = await onMove();
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(60);
  return moved;
}

/** Real mouse double click at page coordinates. */
export async function doubleClick(page, x, y) {
  await moveMouse(page, x, y);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 2 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 2 });
  await sleep(80);
}

/** Dispatch a mouse wheel at page coordinates. */
export async function wheel(page, x, y, deltaY, deltaX = 0) {
  await focusPage(page);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY });
  await sleep(80);
}

/** Enable/disable touch emulation for touch pointer tests. */
export async function setTouch(page, enabled) {
  await page.send('Emulation.setTouchEmulationEnabled', enabled ? { enabled: true, maxTouchPoints: 1 } : { enabled: false });
}

/** Real touch drag from (x1,y1) to (x2,y2). */
export async function touchDrag(page, x1, y1, x2, y2) {
  await focusPage(page);
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1, force: 1 }] });
  await sleep(30);
  await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x2, y: y2, id: 1, force: 1 }] });
  await sleep(30);
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(120);
}

/** Set prefers-reduced-motion emulation. */
export async function setReducedMotion(page, reduce) {
  await page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
  });
}

/** Block requests to external hosts used by the Markdown external-image case. */
export async function blockExternalPageImage(page) {
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['*example.invalid*'] });
}

/** Read raw bytes + headers from the real server. */
export async function fetchBytes(url, options = {}) {
  const response = await fetch(url, options);
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, bytes };
}

/** Read a file from the scenario's fixture copy. */
export async function fixtureBytes(root, rel) {
  return readFile(join(root, rel));
}

/** Read JSON state of the viewer dialog (closed → {open:false}). */
export async function viewerState(page) {
  return page.evaluate(`(() => {
    const d = document.querySelector('dialog.media-viewer');
    if (!d || !d.open) return { open: false };
    const img = d.querySelector('.media-image');
    const video = d.querySelector('.media-video');
    const audio = d.querySelector('.media-audio');
    const stage = d.querySelector('.media-stage');
    const sr = stage ? stage.getBoundingClientRect() : null;
    const ir = img ? img.getBoundingClientRect() : null;
    const media = video || audio;
    return {
      open: true,
      classes: d.className,
      ariaModal: d.getAttribute('aria-modal'),
      ariaLabel: d.getAttribute('aria-label'),
      name: d.querySelector('.media-name')?.textContent ?? null,
      title: d.querySelector('.media-name')?.getAttribute('title') ?? null,
      count: d.querySelector('.media-count')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      countLive: d.querySelector('.media-count')?.getAttribute('aria-live') ?? null,
      scaleText: d.querySelector('.media-scale')?.textContent ?? null,
      scaleLive: d.querySelector('.media-scale')?.getAttribute('aria-live') ?? null,
      hasNav: !!d.querySelector('.media-nav'),
      toolbarHasNav: d.querySelector('.media-toolbar')?.classList.contains('has-nav') ?? false,
      prev: d.querySelector('[data-media="prev"]') ? { disabled: d.querySelector('[data-media="prev"]').disabled } : null,
      next: d.querySelector('[data-media="next"]') ? { disabled: d.querySelector('[data-media="next"]').disabled } : null,
      image: img ? {
        src: img.getAttribute('src'),
        alt: img.getAttribute('alt'),
        inline: img.style.transform,
        computed: getComputedStyle(img).transform,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        complete: img.complete,
        rect: ir ? { x: ir.x, y: ir.y, width: ir.width, height: ir.height, cx: ir.x + ir.width / 2, cy: ir.y + ir.height / 2 } : null,
      } : null,
      video: video ? {
        src: video.getAttribute('src'),
        controls: video.controls,
        playsInline: video.playsInline,
        preload: video.preload,
        autoplay: video.autoplay,
        muted: video.muted,
        paused: video.paused,
        ended: video.ended,
        currentTime: video.currentTime,
        readyState: video.readyState,
        error: video.error ? { code: video.error.code, message: video.error.message } : null,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        duration: Number.isFinite(video.duration) ? video.duration : null,
      } : null,
      audio: audio ? {
        src: audio.getAttribute('src'),
        controls: audio.controls,
        preload: audio.preload,
        autoplay: audio.autoplay,
        paused: audio.paused,
        ended: audio.ended,
        currentTime: audio.currentTime,
        readyState: audio.readyState,
        error: audio.error ? { code: audio.error.code, message: audio.error.message } : null,
        duration: Number.isFinite(audio.duration) ? audio.duration : null,
        card: !!d.querySelector('.media-audio-card'),
        cardName: d.querySelector('.media-audio-name')?.textContent ?? null,
      } : null,
      media: media ? { paused: media.paused, currentTime: media.currentTime } : null,
      stage: sr ? { x: sr.x, y: sr.y, width: sr.width, height: sr.height, cx: sr.x + sr.width / 2, cy: sr.y + sr.height / 2 } : null,
      stageClass: stage?.className ?? null,
      stageBackground: stage ? getComputedStyle(stage).backgroundColor : null,
      stageCursor: stage ? getComputedStyle(stage).cursor : null,
      imageDisplay: img ? getComputedStyle(img).display : null,
      videoDisplay: video ? getComputedStyle(video).display : null,
      audioDisplay: audio ? getComputedStyle(audio).display : null,
      audioCardDisplay: d.querySelector('.media-audio-card') ? getComputedStyle(d.querySelector('.media-audio-card')).display : null,
      imageVisibility: img ? getComputedStyle(img).visibility : null,
      videoVisibility: video ? getComputedStyle(video).visibility : null,
      audioCardVisibility: d.querySelector('.media-audio-card') ? getComputedStyle(d.querySelector('.media-audio-card')).visibility : null,
      notice: (() => {
        const el = d.querySelector('.media-notice');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          role: el.getAttribute('role'),
          ariaLive: el.getAttribute('aria-live'),
          title: el.querySelector('.media-notice-title')?.textContent ?? null,
          desc: el.querySelector('.media-notice-desc')?.textContent ?? null,
          icon: el.querySelector('.icon')?.getAttribute('data-icon') ?? null,
          tabindex: el.getAttribute('tabindex'),
          background: getComputedStyle(el).backgroundColor,
          borderTop: getComputedStyle(el).borderTopWidth + ' ' + getComputedStyle(el).borderTopStyle,
          radius: getComputedStyle(el).borderRadius,
          iconBackground: el.querySelector('.media-notice-icon') ? getComputedStyle(el.querySelector('.media-notice-icon')).backgroundColor : null,
          rect: { x: r.x, y: r.y, width: r.width, height: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 },
        };
      })(),
      dialogOpen: d.open,
      closing: d.classList.contains('is-closing'),
      webFull: d.classList.contains('is-web-full'),
      dialogRect: (() => { const r = d.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })(),
      activeElement: document.activeElement ? { tag: document.activeElement.tagName, cls: String(document.activeElement.className || ''), href: document.activeElement.getAttribute?.('href') || '' } : null,
    };
  })()`);
}

/** Parse the inline image transform string into offsets, scale and rotation. */
export function parseInlineTransform(inline) {
  const match = /translate\(-50%, -50%\) translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\) rotate\(([-\d.]+)deg\)/.exec(inline || '');
  if (!match) throw new Error(`unexpected inline transform: ${inline}`);
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]), rotation: Number(match[4]) };
}

/** Derive scale and rotation from the computed `matrix(...)`. */
export function parseComputedMatrix(matrix) {
  const match = /matrix\(([^)]+)\)/.exec(matrix || '');
  if (!match) throw new Error(`unexpected computed transform: ${matrix}`);
  const [a, b, c, d] = match[1].split(',').map(Number);
  return {
    scale: Math.hypot(a, b),
    rotation: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
    a, b, c, d,
  };
}

/** Expected fit scale for an image inside the measured stage. */
export function expectedFit(image, stage) {
  const raw = Math.min(stage.width / image.naturalWidth, stage.height / image.naturalHeight, 1);
  return Math.min(8, Math.max(0.1, raw));
}

/** Open the toolbar/photo button by data-media name with a real click. */
export async function clickControl(page, control) {
  await realClick(page, `dialog.media-viewer [data-media="${control}"]`);
}

/** Install a window-level click recorder that runs after document handlers. */
export async function installClickRecorder(page) {
  await page.evaluate(`(() => {
    window.__mediaClicks = [];
    window.__mediaPreventDefault = false;
    if (window.__mediaClickProbe) return;
    window.__mediaClickProbe = (event) => {
      window.__mediaClicks.push({
        target: event.target ? event.target.tagName + '.' + String(event.target.className || '') : '',
        defaultPrevented: event.defaultPrevented,
        button: event.button,
      });
      if (window.__mediaPreventDefault && !event.defaultPrevented) event.preventDefault();
    };
    window.addEventListener('click', window.__mediaClickProbe);
  })()`);
}

export async function clickRecorder(page) {
  return page.evaluate('window.__mediaClicks || []');
}

export async function clearClickRecorder(page) {
  await page.evaluate('window.__mediaClicks = []');
}

/** Install a window-level keydown recorder (runs after document handlers). */
export async function installKeyRecorder(page) {
  await page.evaluate(`(() => {
    window.__mediaKeys = [];
    window.__mediaKeyProbe = (event) => {
      window.__mediaKeys.push({ key: event.key, defaultPrevented: event.defaultPrevented, repeat: event.repeat });
    };
    window.addEventListener('keydown', window.__mediaKeyProbe);
  })()`);
}

export async function lastKey(page) {
  return page.evaluate('window.__mediaKeys ? window.__mediaKeys[window.__mediaKeys.length - 1] : null');
}

/** Read the row's DOM dataset sequence for media rows. */
export async function mediaDomOrder(page) {
  return page.evaluate(`Array.from(document.querySelectorAll('.dir-row[data-media]')).map((row) => ({
    file: row.dataset.file, kind: row.dataset.media, src: row.dataset.mediaSrc, name: row.dataset.mediaName,
  }))`);
}

/** Check whether the browser can decode a MIME type at all. */
export async function canPlay(page, mime) {
  return page.evaluate(`(() => {
    const tag = ${JSON.stringify(mime.startsWith('video/'))} ? 'video' : 'audio';
    const el = document.createElement(tag);
    return el.canPlayType(${JSON.stringify(mime)});
  })()`);
}

/** Wait until a media element reaches HAVE_METADATA (readyState >= 1). */
export async function waitMetadata(page, selector, timeout = 4000) {
  return page.waitFor(`(() => { const m = document.querySelector(${JSON.stringify(selector)}); return !!m && m.readyState >= 1; })()`, timeout);
}

/** Parse the opening tags of `.dir-row` entries into decoded attribute maps. */
export function parseDirRows(html) {
  const decode = (value) => value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&');
  const rows = [];
  for (const match of html.matchAll(/<div class="dir-row" ([^>]*)>/g)) {
    const attrs = {};
    for (const attr of match[1].matchAll(/([a-z0-9-]+)="([^"]*)"/g)) {
      attrs[attr[1]] = decode(attr[2]);
    }
    rows.push(attrs);
  }
  return rows;
}

/** `data-islands` tokens from a page body. */
export function islandTokens(html) {
  const match = /data-islands="([^"]*)"/.exec(html);
  return match ? match[1].split(/\s+/).filter(Boolean) : [];
}

/** Fetch HTML with browser navigation headers. */
export async function fetchHtml(url) {
  const response = await fetch(url, {
    headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
  });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

/** Poll until the inline image transform matches the expected values. */
export async function waitInlineTransform(page, expected, tolerance = {}, timeout = 3000) {
  const limits = { scale: 0.004, x: 0.75, y: 0.75, rotation: 0.2, ...tolerance };
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const state = await viewerState(page);
      if (state.open && state.image) {
        last = parseInlineTransform(state.image.inline);
        const ok = (expected.scale === undefined || near(last.scale, expected.scale, limits.scale))
          && (expected.x === undefined || near(last.x, expected.x, limits.x))
          && (expected.y === undefined || near(last.y, expected.y, limits.y))
          && (expected.rotation === undefined || near(last.rotation, expected.rotation, limits.rotation));
        if (ok) return last;
      }
    } catch { /* transient */ }
    await sleep(20);
  }
  throw new Error(`inline transform never matched ${JSON.stringify(expected)}; last=${JSON.stringify(last)}`);
}

/** Poll until the stage width is within a tolerance of the expected width. */
export async function waitStageWidth(page, width, tolerance = 2, timeout = 4000) {
  const ok = await waitUntil(
    page,
    `(() => { const r = document.querySelector('.media-stage')?.getBoundingClientRect(); return !!r && Math.abs(r.width - ${width}) <= ${tolerance}; })()`,
    { timeout },
  );
  if (!ok) throw new Error(`stage width never reached ${width}`);
}

/** Poll until native fullscreen is inside the media panel (or exited). */
export async function waitFullscreen(page, active, timeout = 4000) {
  return page.waitFor(
    active
      ? `document.fullscreenElement?.classList.contains('media-panel') === true`
      : `document.fullscreenElement === null`,
    timeout,
  );
}
