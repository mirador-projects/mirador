// Shared helpers for the SET-04..SET-10 settings page scenarios.
// Files starting with `_` are ignored by the feature runner and feature-map gate.
import { createHash } from 'node:crypto';
import { request as nodeHttpsRequest } from 'node:https';
import { readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  fetchText,
  newGlobalSettingsLink as harnessNewGlobalSettingsLink,
  newSettingsLink as harnessNewSettingsLink,
  openSettingsLink,
  sleep,
} from '../../support/harness.mjs';

export {
  fetchText,
  openSettingsLink,
  readFile,
  readdir,
  realpath,
  sleep,
  stat,
  writeFile,
};

/** Block briefly without a busy loop while a settings process finishes stopping. */
function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `settings-link` restarts the on-demand settings process. On a loaded machine
 * the old process can still be winding down when the next link is requested;
 * retry the CLI call instead of letting a transient missing-link output fail
 * the scenario.
 */
export function newSettingsLink(server) {
  return retryLink(() => harnessNewSettingsLink(server));
}

export function newGlobalSettingsLink(server) {
  return retryLink(() => harnessNewGlobalSettingsLink(server));
}

function retryLink(attemptFn) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return attemptFn();
    } catch (error) {
      lastError = error;
      pause(150);
    }
  }
  throw lastError;
}

/** Poll until `predicate` is truthy; never relies on a fixed sleep for correctness. */
export async function waitUntil(predicate, { timeout = 5000, interval = 60 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await predicate();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await sleep(interval);
  }
  return last && typeof last !== 'boolean' ? last : false;
}

export function decodeEntities(text) {
  return String(text)
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function attr(tag, name) {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return match ? decodeEntities(match[1]) : null;
}

export function stripTemplates(html) {
  return String(html).replace(/<template\b[^>]*>[\s\S]*?<\/template>/g, '');
}

export function formValues(html, overrides = {}) {
  const source = stripTemplates(html);
  const values = {};
  for (const match of source.matchAll(/<input\b[^>]*>/g)) {
    const tag = match[0];
    const name = attr(tag, 'name');
    if (!name) continue;
    const type = (attr(tag, 'type') || 'text').toLowerCase();
    if (type === 'file') continue;
    if (type === 'checkbox') {
      if (/\s+checked(?=[\s>])/.test(tag)) values[name] = attr(tag, 'value') || 'on';
      continue;
    }
    values[name] = attr(tag, 'value') ?? '';
  }
  for (const match of source.matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>/g)) {
    const open = match[0].slice(0, match[0].indexOf('>') + 1);
    const name = attr(open, 'name');
    if (!name) continue;
    const selected = /<option\b[^>]*\sselected(?:\s|>|=)[^>]*>/.exec(match[1])
      || /<option\b[^>]*value="([^"]*)"[^>]*\sselected(?:\s|>|=)/.exec(match[1]);
    values[name] = selected ? (attr(selected[0], 'value') ?? '') : '';
  }
  return { ...values, ...overrides };
}

export function fieldValue(html, name) {
  return formValues(html)[name] ?? '';
}

export function csrfOf(html) {
  return fieldValue(html, 'csrf');
}

/** Clean URL for a settings origin (run-unit or global). */
export function cleanUrl(origin) {
  return `${origin}/settings?__mirador=settings`;
}

export async function postForm(clean, cookie, values, { accept = 'application/json', headers = {}, files = [] } = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    form.append(key, value);
  }
  for (const file of files) {
    const bytes = file.bytes ?? new Uint8Array();
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: file.type || 'application/octet-stream' });
    form.append(file.name, blob, file.filename || 'upload.bin');
  }
  const requestHeaders = { cookie, ...headers };
  if (accept) requestHeaders.accept = accept;
  return fetch(clean, { method: 'POST', headers: requestHeaders, body: form, redirect: 'manual' });
}

export async function postJson(clean, cookie, values, options) {
  const response = await postForm(clean, cookie, values, options);
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, body, text, response };
}

export async function openRunSession(server, viaBrowser = false) {
  const link = newSettingsLink(server);
  const opened = await openSettingsLink(link);
  const clean = cleanUrl(new URL(link).origin);
  return { link, clean, ...opened };
}

export async function openRunPageHtml(server, viaBrowser = false) {
  const session = await openRunSession(server, viaBrowser);
  const page = await fetchText(session.clean, { headers: { cookie: session.cookie } });
  return { ...session, html: page.text, headers: page.headers };
}

export async function openGlobalSession(server) {
  const link = newGlobalSettingsLink(server);
  const opened = await openSettingsLink(link);
  const clean = cleanUrl(new URL(link).origin);
  const page = await fetchText(clean, { headers: { cookie: opened.cookie } });
  return { link, clean, ...opened, html: page.text, headers: page.headers };
}

/** Node-side HTTPS request with self-signed acceptance (TLS scenario only). */
export function httpsRequest(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = nodeHttpsRequest(url, { method, headers, rejectUnauthorized: false, timeout: 8000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`timeout: ${url}`)));
    if (body) req.write(body);
    req.end();
  });
}

export async function httpsOpenLink(link) {
  const response = await httpsRequest(link, {
    headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
  });
  const setCookie = (response.headers['set-cookie'] || [])[0] || '';
  return {
    status: response.status,
    location: response.headers.location,
    setCookie,
    cookie: setCookie.split(';')[0],
  };
}

export async function httpsFetchText(url, { cookie = '', headers = {} } = {}) {
  return httpsRequest(url, { headers: { accept: 'text/html', ...(cookie ? { cookie } : {}), ...headers } });
}

export async function openPage(browser, link, { width = 1440, height = 900 } = {}) {
  const page = await browser.openPage();
  await page.setViewport(width, height);
  await page.goto(link);
  return page;
}

export async function waitMounted(page, timeout = 5000) {
  return page.waitFor("window.__miradorIslands?.mounted.includes('settings')", timeout);
}

export async function waitFor(page, expression, timeout = 4000) {
  return page.waitFor(expression, timeout);
}

export async function waitToast(page, text = '保存成功', timeout = 6000) {
  return page.waitFor(`document.getElementById('mirador-toast')?.textContent === ${JSON.stringify(text)}`, timeout);
}

export async function setValue(page, selector, value, event = 'input') {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.value = ${JSON.stringify(value)};
    element.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
    return true;
  })()`);
}

export async function checkBox(page, selector, checked = true) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.checked = ${JSON.stringify(checked)};
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
}

export async function jsClick(page, selector) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.click();
    return true;
  })()`);
}

export async function openGroup(page, title) {
  return page.evaluate(`(() => {
    const group = [...document.querySelectorAll('details.settings-group')]
      .find((item) => item.querySelector('.settings-summary-title')?.textContent === ${JSON.stringify(title)});
    if (!group) return false;
    group.open = true;
    return true;
  })()`);
}

export async function setFileBytes(page, selector, filename, size, { text = null, type = 'application/octet-stream' } = {}) {
  return page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) return false;
    const body = ${text === null ? `new Uint8Array(${JSON.stringify(size)})` : `new TextEncoder().encode(${JSON.stringify(text)})`};
    const dt = new DataTransfer();
    dt.items.add(new File([body], ${JSON.stringify(filename)}, { type: ${JSON.stringify(type)} }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.files.length;
  })()`);
}

export async function mouseMove(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
}

export async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

export async function pressEscape(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}

export function sha256Hex(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function toolDigest(text) {
  return sha256Hex(text).slice(0, 12);
}

export async function readTomlLines(path, filter) {
  const text = await readFile(path, 'utf8');
  return text.split('\n').filter((line) => line.includes(filter));
}

export async function listFiles(dir) {
  try { return await readdir(dir); } catch { return []; }
}

export function joinPath(...parts) {
  return join(...parts);
}

/** Build a session for a new run-unit settings process and return its clean URL. */
export async function newRunLink(server) {
  const link = newSettingsLink(server);
  return { link, origin: new URL(link).origin, clean: cleanUrl(new URL(link).origin) };
}
