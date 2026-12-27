// Shared browser/HTTP helpers for the SRC-01..SRC-04 integration scenarios.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep } from '../../support/harness.mjs';

export const near = (actual, expected, tolerance = 1) => Math.abs(actual - expected) <= tolerance;

/** Navigation fetch: explicit document headers avoid Node fetch's wildcard-Accept subresource path. */
export async function navFetch(url, { method = 'GET', headers = {} } = {}) {
  const finalHeaders = new Headers(headers);
  if (!finalHeaders.has('accept')) finalHeaders.set('accept', 'text/html');
  if (!finalHeaders.has('sec-fetch-mode')) finalHeaders.set('sec-fetch-mode', 'navigate');
  if (!finalHeaders.has('sec-fetch-dest')) finalHeaders.set('sec-fetch-dest', 'document');
  return fetch(url, { method, headers: finalHeaders, redirect: 'manual' });
}

export function actionsOf(html) {
  const block = /<div class="island-actions">([\s\S]*?)<\/div>/.exec(html)?.[1] || '';
  return [...block.matchAll(/class="action[^"]*"[^>]*?data-tip="([^"]+)"/g)].map((match) => match[1]);
}

export function metaLabelsOf(html) {
  const block = /<div class="island-meta">([\s\S]*?)<\/div>/.exec(html)?.[1] || '';
  return [...block.matchAll(/<span class="island-meta-item[^"]*"[^>]*>([^<]*)<\/span>/g)].map((match) => match[1]);
}

export function dataIslandsOf(html) {
  const body = /<body[^>]*>/.exec(html)?.[0] || '';
  const match = /data-islands="([^"]*)"/.exec(body);
  return match ? match[1].split(/\s+/).filter(Boolean) : [];
}

/**
 * True when `data-islands` contains every required token and none of the
 * excluded ones. Full page-kind manifests are pinned by the UI-01/UI-10
 * contract tests; source scenarios assert only the islands their feature
 * mounts or must exclude.
 */
export function islandsMatch(html, required, excluded = []) {
  const islands = dataIslandsOf(html);
  return required.every((name) => islands.includes(name))
    && excluded.every((name) => !islands.includes(name));
}

/** Normal source pages mount filetools/source/minimap and no doc/dir/media islands. */
export function normalSourceIslands(html) {
  return islandsMatch(
    html,
    ['filetools', 'source', 'minimap'],
    ['toc', 'code', 'linetarget', 'export', 'dirrows', 'dirzip', 'media'],
  );
}

/** Lightweight source pages keep filetools and drop source/minimap plus every other feature island. */
export function lightSourceIslands(html) {
  return islandsMatch(
    html,
    ['filetools'],
    ['source', 'minimap', 'toc', 'code', 'linetarget', 'export', 'dirrows', 'dirzip', 'media'],
  );
}

export function wrapTagOf(html) {
  return /<div class="source-wrap[^>]*>/.exec(html)?.[0] || '';
}

export function codeOf(html) {
  return /<pre class="code">([\s\S]*?)<\/pre>/.exec(html)?.[1] || '';
}

export function sourceCodeText(html) {
  const body = /<code[^>]*>([\s\S]*?)<\/code>/.exec(codeOf(html))?.[1] || '';
  return body
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

export function countMatches(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

export async function waitIsland(page, name, timeout = 6000) {
  return page.waitFor(`window.__miradorIslands?.mounted.includes('${name}')`, timeout);
}

export async function waitUntil(page, expression, { timeout = 5000, interval = 35 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(`Boolean(${expression})`)) return true;
    } catch { /* navigation/transient DOM */ }
    await sleep(interval);
  }
  return false;
}

export async function boxOf(page, selector, index = 0) {
  return page.evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
      display: cs.display, opacity: Number.parseFloat(cs.opacity), visibility: cs.visibility,
    };
  })()`);
}

export async function pointOf(page, selector, index = 0) {
  return page.evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  })()`);
}

export async function moveMouse(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
}

export async function mouseDown(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
}

export async function mouseUp(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

/** Real pointer click on a selector (moves, presses and releases). */
export async function realClick(page, selector, index = 0) {
  const point = await pointOf(page, selector, index);
  if (!point) throw new Error(`realClick: missing ${selector}[${index}]`);
  await moveMouse(page, point.x, point.y);
  await mouseDown(page, point.x, point.y);
  await mouseUp(page, point.x, point.y);
  return point;
}

/** Press at `from`, move through a few intermediate points, release at `to`. */
export async function dragFromTo(page, from, to, steps = 4) {
  await moveMouse(page, from.x, from.y);
  await mouseDown(page, from.x, from.y);
  for (let step = 1; step <= steps; step += 1) {
    const x = from.x + ((to.x - from.x) * step) / steps;
    const y = from.y + ((to.y - from.y) * step) / steps;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
  }
  await mouseUp(page, to.x, to.y);
}

export async function wheel(page, x, y, deltaY, deltaX = 0) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY });
}

const KEY_CODES = { Enter: 13, Escape: 27, Tab: 9, ' ': 32, Shift: 16 };

export async function pressKey(page, key, code = key, modifiers = 0) {
  const vk = KEY_CODES[key] || 0;
  await page.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers,
  });
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers,
  });
}

export async function pressEnter(page, shift = false) {
  await pressKey(page, 'Enter', 'Enter', shift ? 8 : 0);
}

export async function pressEscape(page) {
  await pressKey(page, 'Escape', 'Escape');
}

/** Install a deterministic clipboard sink (Headless Chrome has no OS clipboard). */
export async function installClipboard(page, { fail = false } = {}) {
  await page.evaluate(`(() => {
    window.__copied = '';
    window.__clipboardCalls = 0;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__clipboardCalls += 1;
          ${fail ? "throw new Error('clipboard denied');" : 'window.__copied = text;'}
        },
      },
    });
  })()`);
}

/** Run a script before every document in this page. */
export async function addInitScript(page, source) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source });
}

export function numberedLines(count, makeLine) {
  const lines = [];
  for (let index = 1; index <= count; index += 1) lines.push(makeLine(index));
  return `${lines.join('\n')}\n`;
}

export async function writeGenerated(root, files) {
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, name), content);
  }
}

export { sleep };
