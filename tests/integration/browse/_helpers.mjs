// Shared helpers for the browse category integration scenarios.
import http from 'node:http';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep } from '../../support/harness.mjs';

/** Exact sandbox CSP carried by every image/svg+xml response. */
export const SVG_SANDBOX_CSP = 'sandbox allow-top-navigation-by-user-activation';

/** Encode a relative path for a request URL (one segment at a time). */
export function encodePath(rel) {
  return rel
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Send a literal HTTP path without WHATWG URL normalization, so `..`, `%2f`
 * and protocol-relative paths reach the server exactly as written.
 */
export function rawRequest(server, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.port, path, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body,
            text: body.toString('utf8'),
            header: (name) => res.headers[String(name).toLowerCase()] || '',
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** Fetch a URL with document headers (navigation semantics). */
export async function navFetchText(url, opts = {}) {
  return fetchText(url, opts);
}

/** Minimal stored-ZIP writer with UTF-8 names and explicit directory entries. */
export function makeZip(entries) {
  const files = entries.map((entry) => {
    if (typeof entry === 'string') return { name: entry, data: Buffer.alloc(0) };
    const data = entry.data === undefined ? Buffer.alloc(0) : Buffer.from(entry.data);
    return {
      name: entry.dir && !entry.name.endsWith('/') ? `${entry.name}/` : entry.name,
      data,
    };
  });
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const isDir = file.name.endsWith('/');
    const crc = isDir ? 0 : crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, file.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(isDir ? (0o040755 << 16) >>> 0 : (0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + file.data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export async function writeZipFile(path, entries) {
  await writeFile(path, makeZip(entries));
}

/** Read entry names from a ZIP buffer through its central directory. */
export function zipNames(buffer) {
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip: EOCD not found');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const names = [];
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('zip: bad central header');
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    names.push(buffer.subarray(offset + 46, offset + 46 + nameLen).toString('utf8'));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Create a directory tree from a { 'rel/path': string|Buffer } map. */
export async function seedTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, content);
  }
}

export async function seedEmptyDirs(root, dirs) {
  for (const dir of dirs) {
    await mkdir(join(root, dir), { recursive: true });
  }
}

export { mkdir, readFile, symlink, writeFile };

/** Script injected before every document to observe/control `/_nav` fetches. */
export const NAV_PROBE_SCRIPT = `(() => {
  const orig = window.fetch.bind(window);
  const ctl = () => { try { return JSON.parse(sessionStorage.getItem('__browseNavCtl') || '{}'); } catch { return {}; } };
  const log = (url) => { try { const l = JSON.parse(sessionStorage.getItem('__browseNavLog') || '[]'); l.push(url); sessionStorage.setItem('__browseNavLog', JSON.stringify(l)); } catch {} };
  const logTime = (url) => { try { const l = JSON.parse(sessionStorage.getItem('__browseNavTimes') || '[]'); l.push({ url, t: performance.now() }); sessionStorage.setItem('__browseNavTimes', JSON.stringify(l)); } catch {} };
  window.__browseNavFetches = [];
  window.fetch = async (url, opts) => {
    const s = String(url);
    if (s.includes('/_nav')) {
      window.__browseNavFetches.push(s);
      log(s);
      logTime(s);
      const c = ctl();
      if (c.slow) await new Promise((resolve) => setTimeout(resolve, c.slow));
      const once = (c.failOnce || []).find((needle) => s.includes(needle));
      if (once) {
        c.failOnce = c.failOnce.filter((needle) => needle !== once);
        sessionStorage.setItem('__browseNavCtl', JSON.stringify(c));
        return new Response('nav probe failure', { status: 500 });
      }
      const always = (c.fail || []).find((needle) => s.includes(needle));
      if (always) return new Response('nav probe failure', { status: 500 });
    }
    return orig(url, opts);
  };
})();`;

export async function installNavProbe(page) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: NAV_PROBE_SCRIPT });
}

export async function setNavControl(page, control) {
  await page.evaluate(`sessionStorage.setItem('__browseNavCtl', ${JSON.stringify(JSON.stringify(control))})`);
}

export async function clearNavLog(page) {
  await page.evaluate(`sessionStorage.setItem('__browseNavLog', '[]'); sessionStorage.setItem('__browseNavTimes', '[]')`);
}

export async function readNavLog(page) {
  return page.evaluate(`(() => { try { return JSON.parse(sessionStorage.getItem('__browseNavLog') || '[]'); } catch { return []; } })()`);
}

/** Like readNavLog, but each entry keeps the browser-side performance.now() timestamp. */
export async function readNavTimeLog(page) {
  return page.evaluate(`(() => { try { return JSON.parse(sessionStorage.getItem('__browseNavTimes') || '[]'); } catch { return []; } })()`);
}

export async function readStorage(page, key) {
  return page.evaluate(`sessionStorage.getItem(${JSON.stringify(key)})`);
}

export async function writeStorage(page, key, value) {
  await page.evaluate(`sessionStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
}

export async function clearStorage(page, key) {
  await page.evaluate(`sessionStorage.removeItem(${JSON.stringify(key)})`);
}

export async function waitForMounted(page, island, timeout = 4000) {
  const label = island.replaceAll("'", "\\'");
  return page.waitFor(`window.__miradorIslands?.mounted.includes('${label}')`, timeout);
}

/** Center point of the selector after scrolling it into view. */
export async function pointOf(page, selector, index = 0) {
  return page.evaluate(`(() => {
    const nodes = document.querySelectorAll(${JSON.stringify(selector)});
    const el = nodes[${index}];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), width: Math.round(r.width), height: Math.round(r.height), left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  })()`);
}

/** Real CDP mouse click (moved → pressed → released) on the selector. */
export async function realClick(page, selector, { index = 0, modifiers = 0, button = 'left', buttons = 1 } = {}) {
  const point = await pointOf(page, selector, index);
  if (!point || point.width === 0) throw new Error(`click target not visible: ${selector}[${index}]`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await sleep(30);
  await page.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: point.x, y: point.y, button, buttons, clickCount: 1, modifiers,
  });
  await page.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: point.x, y: point.y, button, buttons: 0, clickCount: 1, modifiers,
  });
  return point;
}

export async function realClickAt(page, point) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await sleep(30);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
}

export async function pressKey(page, key, { code = key, keyCode = 0, modifiers = 0 } = {}) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
}

export async function pressEscape(page) {
  return pressKey(page, 'Escape', { code: 'Escape', keyCode: 27 });
}

export async function touchStart(page, point) {
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y, id: 1, force: 1 }] });
}

export async function touchEnd(page) {
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

export async function touchTap(page, selector, { index = 0 } = {}) {
  const point = await pointOf(page, selector, index);
  if (!point) throw new Error(`tap target missing: ${selector}`);
  await touchStart(page, point);
  await sleep(20);
  await touchEnd(page);
  return point;
}

export async function closeExtraTargets(page, knownUrls) {
  try {
    const { targetInfos } = await page.cdp.send('Target.getTargets');
    const extras = targetInfos.filter((target) => target.type === 'page'
      && target.url.startsWith('http://127.0.0.1')
      && !knownUrls.some((url) => target.url === url));
    for (const target of extras) {
      try { await page.cdp.send('Target.closeTarget', { targetId: target.targetId }); } catch { /* closed */ }
    }
    return extras.length;
  } catch {
    return 0;
  }
}

export function sleepMs(ms) {
  return sleep(ms);
}

/**
 * Wait until the browser has committed two animation frames. Use this after a
 * pointer/click interaction when asserting a *negative* outcome (no navigation,
 * no return record, menu stays open) so no fixed wall-clock sleep is needed.
 */
export async function settle(page) {
  await page.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
}

/** Parse JSON without throwing; returns null for non-JSON bodies. */
export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Find a nav node by name (depth-first), or null. */
export function navNode(nodes, name) {
  for (const node of nodes || []) {
    if (node.name === name) return node;
    const found = navNode(node.children, name);
    if (found) return found;
  }
  return null;
}

/** Find a nav node by root-relative path (depth-first), or null. */
export function navNodePath(nodes, path) {
  for (const node of nodes || []) {
    if (node.path === path) return node;
    const found = navNodePath(node.children, path);
    if (found) return found;
  }
  return null;
}

/** Collect every prefixed href from a nav tree. */
export function navHrefs(nodes, out = []) {
  for (const node of nodes || []) {
    if (node.href) out.push(node.href);
    navHrefs(node.children, out);
  }
  return out;
}

/** First `<section class="empty-state ...>...</section>` block, or ''. */
export function emptySection(html) {
  const match = /<section class="empty-state[\s\S]*?<\/section>/.exec(html);
  return match ? match[0] : '';
}

const ZIP_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function zipCrc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ ZIP_CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function zipCrc32Update(crc, byte) {
  return ((crc >>> 8) ^ ZIP_CRC_TABLE[(crc ^ byte) & 0xff]) >>> 0;
}

function zipKeys(password) {
  const keys = [0x12345678, 0x23456789, 0x34567890];
  for (const byte of password) {
    keys[0] = zipCrc32Update(keys[0], byte);
    // Math.imul keeps the 32-bit product exact; plain * would lose precision.
    keys[1] = (Math.imul((keys[1] + (keys[0] & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    keys[2] = zipCrc32Update(keys[2], (keys[1] >>> 24) & 0xff);
  }
  return keys;
}

function zipStreamByte(keys) {
  const base = (keys[2] | 2) & 0xffff;
  return ((base * (base ^ 1)) >>> 8) & 0xff;
}

function zipEncrypt(keys, plain) {
  const out = Buffer.alloc(plain.length);
  for (let index = 0; index < plain.length; index += 1) {
    out[index] = plain[index] ^ zipStreamByte(keys);
    const byte = plain[index];
    keys[0] = zipCrc32Update(keys[0], byte);
    keys[1] = (Math.imul((keys[1] + (keys[0] & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    keys[2] = zipCrc32Update(keys[2], (keys[1] >>> 24) & 0xff);
  }
  return out;
}

/**
 * Build a real ZipCrypto (PKZIP classic) encrypted stored ZIP in memory.
 * Used by SEC-10/BRW-09 so encrypted-archive behaviour does not depend on
 * another feature's fixture. Passwords are UTF-8; entries are stored (no
 * compression) with a data descriptor (flag bit 3), matching the format the
 * server's `zip` crate decrypts.
 */
export function makeEncryptedZip(entries, password) {
  const passwordBytes = Buffer.from(password, 'utf8');
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const time = 0x0000;
  const date = 0x0021;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.data === undefined ? Buffer.alloc(0) : Buffer.from(entry.data);
    const crc = zipCrc32(data);
    const keys = zipKeys(passwordBytes);
    const header = Buffer.alloc(12);
    for (let index = 0; index < 11; index += 1) header[index] = Math.floor(Math.random() * 256);
    // General-purpose bit 3 is set, so the password check byte is the high
    // byte of the DOS time, not the CRC.
    header[11] = (time >>> 8) & 0xff;
    const payload = Buffer.concat([zipEncrypt(keys, header), zipEncrypt(keys, data)]);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0009, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, payload);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(payload.length, 8);
    descriptor.writeUInt32LE(data.length, 12);
    localParts.push(descriptor);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0009, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + payload.length + descriptor.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/** Write a real ZipCrypto-encrypted ZIP to `path`. */
export async function writeEncryptedZip(path, entries, password) {
  await writeFile(path, makeEncryptedZip(entries, password));
}
