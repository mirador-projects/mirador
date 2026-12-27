// Shared helpers for the markdown integration scenarios (MD-01..MD-07).
//
// These helpers stay out of the runner's discovery because the file name starts
// with `_`; only render.mjs and document.mjs export feature scenarios.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Line number (1-based) of the first line containing `marker`. */
export function lineNumber(text, marker) {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not found: ${marker}`);
  return index + 1;
}

export async function fixtureText(root, name) {
  return readFile(join(root, name), 'utf8');
}

/** Body markup of a full page (without the head / topbar). */
export function articleOf(html) {
  const start = html.indexOf('<article class="markdown-body">');
  if (start < 0) return '';
  const end = html.indexOf('</article></div></article>', start);
  return html.slice(start, end < 0 ? undefined : end);
}

export function between(text, from, to) {
  const start = text.indexOf(from);
  if (start < 0) return '';
  const rest = text.slice(start + from.length);
  const end = rest.indexOf(to);
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * Real mouse click through CDP at the element's center. Scrolls the element
 * into view first so coordinates are inside the viewport.
 */
export async function clickLocator(page, selector, { modifiers = 0 } = {}) {
  const point = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    return { x, y, width: Math.round(rect.width), height: Math.round(rect.height) };
  })()`);
  if (!point) throw new Error(`clickLocator: missing ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1, modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1, modifiers });
  return point;
}

export async function pressEscape(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
}

/**
 * Wait for two rendering frames (scroll rAF / Preact effect flush) before a
 * negative or geometry assertion. A timer fallback still resolves when the
 * headless page throttles rAF; this is frame-based, not a fixed sleep.
 */
export async function settle(page, ms = 140) {
  await page.evaluate(`new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(true); } };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    setTimeout(finish, ${ms});
  })`);
}

/** Run a guarded synthetic click; returns whether a listener prevented default. */
export async function guardedClick(page, selector, init = {}) {
  return page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { missing: true };
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...${JSON.stringify(init)} });
    let seen = null;
    const guard = (e) => { seen = e.defaultPrevented; e.preventDefault(); };
    document.addEventListener('click', guard, { once: true });
    el.dispatchEvent(event);
    return { seen, prevented: event.defaultPrevented };
  })()`);
}

const PROBE_SOURCE = `
(() => {
  window.__consoleErrors = [];
  const realConsoleError = console.error.bind(console);
  console.error = (...args) => {
    try { window.__consoleErrors.push(args.map((arg) => String(arg)).join(' ').slice(0, 300)); } catch {}
    realConsoleError(...args);
  };
  window.addEventListener('error', (event) => {
    try { window.__consoleErrors.push('window.error: ' + String(event.message || event.error || '').slice(0, 300)); } catch {}
  });
  window.__io = [];
  const RealIO = window.IntersectionObserver;
  if (RealIO) {
    window.IntersectionObserver = class extends RealIO {
      constructor(callback, options) {
        super(callback, options);
        window.__io.push({
          root: options && options.root ? (options.root.className || options.root.tagName || 'other') : null,
          rootMargin: options && options.rootMargin ? options.rootMargin : '',
          targets: [],
          t: Math.round(performance.now()),
        });
      }
      observe(target) {
        const list = window.__io;
        if (list.length) list[list.length - 1].targets.push(target && (target.className || target.tagName) || '');
        return super.observe(target);
      }
    };
  }
  window.__highlighted = [];
  document.addEventListener('mirador:highlighted', (event) => {
    const target = event.target;
    window.__highlighted.push({ t: Math.round(performance.now()), cls: String(target && target.className || ''), tag: target && target.tagName || '' });
  }, true);
  window.__showModalCalls = 0;
  const realShowModal = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    window.__showModalCalls += 1;
    return realShowModal.call(this);
  };
  window.__lineEvents = [];
  function attachLineProbe() {
    const article = document.querySelector('.markdown-body');
    if (!article || article.dataset.probeAttached === '1') return;
    article.dataset.probeAttached = '1';
    let was = false;
    let lastOn = 0;
    const record = () => {
      const current = document.querySelector('.line-target');
      const now = !!current;
      if (now === was) return;
      was = now;
      const t = Math.round(performance.now());
      if (now) lastOn = t;
      window.__lineEvents.push({
        t,
        on: now,
        tag: current ? current.tagName : '',
        text: current ? (current.textContent || '').trim().slice(0, 24) : '',
        hash: location.hash,
        duration: now ? 0 : t - lastOn,
      });
    };
    record();
    new MutationObserver(record).observe(article, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('DOMContentLoaded', attachLineProbe);
  new MutationObserver(attachLineProbe).observe(document, { childList: true, subtree: true });
})();
`;

/** Install IntersectionObserver/highlight/dialog/line-target probes before navigation. */
export async function installDocProbes(page) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE_SOURCE });
}

/** Stub the clipboard API so copy buttons can be asserted without permissions. */
export async function stubClipboard(page, { fails = false } = {}) {
  await page.evaluate(`(() => {
    window.__copiedTexts = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          if (${fails ? 'true' : 'false'}) throw new Error('denied');
          window.__copiedTexts.push(text);
        },
      },
    });
  })()`);
}

/** Stub `document.execCommand('copy')` used by the legacy clipboard fallback. */
export async function stubLegacyClipboard(page, { succeeds = true } = {}) {
  await page.evaluate(`(() => {
    window.__legacyCopied = '';
    document.execCommand = (command) => {
      window.__legacyCopied = document.activeElement && 'value' in document.activeElement ? document.activeElement.value : '';
      return ${succeeds ? 'true' : 'false'} && command === 'copy';
    };
  })()`);
}

/** Wait until the media viewer dialog closes. */
export async function waitDialogClosed(page, timeoutMs = 3000) {
  return page.waitFor(`document.querySelector('dialog.media-viewer')?.open !== true`, timeoutMs);
}
