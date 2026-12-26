// Shared helpers for the export integration scenarios (EXP-01..EXP-05).
// Underscore prefix keeps this file out of the runner/feature-map discovery.
import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { sleep } from '../../support/harness.mjs';

export { sleep };

/** Poll a Node-side condition (for CDP state held outside the page). */
export async function waitUntil(predicate, timeout = 5000, interval = 25) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(interval);
  }
  return false;
}

/** Native element click evaluated in the page. */
export async function click(page, selector) {
  return page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
}

/** Press a single key through CDP so native activation and capture listeners run. */
export async function press(page, key) {
  const codes = {
    Enter: { code: 'Enter', vk: 13, text: '\r' },
    ' ': { code: 'Space', vk: 32, text: ' ' },
    Escape: { code: 'Escape', vk: 27 },
    Tab: { code: 'Tab', vk: 9 },
    ArrowDown: { code: 'ArrowDown', vk: 40 },
    ArrowUp: { code: 'ArrowUp', vk: 38 },
  };
  const entry = codes[key] || { code: key, vk: 0 };
  if (entry.text) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: entry.code, text: entry.text, windowsVirtualKeyCode: entry.vk, nativeVirtualKeyCode: entry.vk });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: entry.code, windowsVirtualKeyCode: entry.vk, nativeVirtualKeyCode: entry.vk });
    return;
  }
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: entry.code, windowsVirtualKeyCode: entry.vk, nativeVirtualKeyCode: entry.vk });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: entry.code, windowsVirtualKeyCode: entry.vk, nativeVirtualKeyCode: entry.vk });
}

/** Real pointer click through CDP at viewport coordinates. */
export async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

/**
 * Capture Blob downloads and anchor downloads without leaving the page.
 * Blob downloads (PNG/Single HTML) record the blob + download name; anchor
 * downloads (offline package / folder zip) record href + download name.
 */
export async function installDownloadCapture(page) {
  await page.evaluate(`(() => {
    if (!window.__origCreateObjectURL) window.__origCreateObjectURL = URL.createObjectURL.bind(URL);
    if (!window.__origAnchorClick) window.__origAnchorClick = HTMLAnchorElement.prototype.click;
    window.__downloads = [];
    window.__anchorDownloads = [];
    URL.createObjectURL = (blob) => {
      const url = window.__origCreateObjectURL(blob);
      window.__downloads.push({ url, blob, name: '' });
      return url;
    };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        const last = window.__downloads[window.__downloads.length - 1];
        if (last && last.url === this.href) { last.name = this.download; return; }
        window.__anchorDownloads.push({ href: this.href, name: this.download });
        return;
      }
      return window.__origAnchorClick.call(this);
    };
  })()`);
}

export async function resetDownloadCapture(page) {
  await page.evaluate(`(() => { window.__downloads = []; window.__anchorDownloads = []; })()`);
}

export async function waitForDownload(page, count = 1, timeout = 15000) {
  const ok = await page.waitFor(`window.__downloads.length >= ${count}`, timeout);
  if (!ok) throw new Error(`download ${count} did not start within ${timeout}ms`);
}

export async function waitForAnchorDownload(page, count = 1, timeout = 10000) {
  const ok = await page.waitFor(`window.__anchorDownloads.length >= ${count}`, timeout);
  if (!ok) throw new Error(`anchor download ${count} did not start within ${timeout}ms`);
}

export async function downloadMeta(page, index = 0) {
  return page.evaluate(`(async () => {
    const entry = window.__downloads[${index}];
    if (!entry) return null;
    const bytes = new Uint8Array(await entry.blob.slice(0, 8).arrayBuffer());
    return { name: entry.name, type: entry.blob.type, size: entry.blob.size, magic: Array.from(bytes) };
  })()`);
}

export async function downloadText(page, index = 0) {
  return page.evaluate(`(async () => {
    const entry = window.__downloads[${index}];
    return entry ? await entry.blob.text() : '';
  })()`);
}

/**
 * Inspect a captured PNG in the browser: dimensions, corner pixel, an optional
 * palette probe pixel, and how many saturated red pixels the red image left.
 */
export async function inspectPng(page, { index = 0, probe = null } = {}) {
  return page.evaluate(`(async () => {
    const entry = window.__downloads[${index}];
    if (!entry) return null;
    const bitmap = await createImageBitmap(entry.blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const corner = Array.from(ctx.getImageData(2, 2, 1, 1).data);
    let probePixel = null;
    const probe = ${JSON.stringify(probe)};
    if (probe) {
      const scale = bitmap.width / probe.articleWidth;
      probePixel = Array.from(ctx.getImageData(Math.round(probe.left * scale), Math.round(probe.top * scale), 1, 1).data);
    }
    let redPixels = 0;
    let coloredPixels = 0;
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r > 235 && g < 30 && b < 30) redPixels += 1;
      if (Math.max(r, g, b) - Math.min(r, g, b) > 24) coloredPixels += 1;
    }
    return { width: bitmap.width, height: bitmap.height, corner, probePixel, redPixels, coloredPixels };
  })()`);
}

/** Write exported HTML into the scenario temp dir and return a file:// URL. */
export async function writeExportFile(ctx, name, html) {
  const dir = join(ctx.fixtureTempDir, 'exported');
  await mkdir(dir, { recursive: true });
  const path = join(dir, name);
  await writeFile(path, html);
  return pathToFileURL(path).href;
}

export async function openExportMenu(page) {
  await click(page, '#export-html');
  // Under parallel suite load the first export click can take longer than the
  // old 2.5s budget before the island binds and opens the menu.
  const open = await page.waitFor(`document.getElementById('export-menu')?.hidden === false`, 6000);
  if (!open) throw new Error('export menu did not open');
}

export async function startSingleExport(page) {
  await openExportMenu(page);
  await click(page, '#export-single');
}

export async function startOfflineExport(page) {
  await openExportMenu(page);
  await click(page, '#export-offline');
}

export async function waitForExportDialog(page, timeout = 12000) {
  const ok = await page.waitFor(`document.querySelector('.export-confirm') !== null`, timeout);
  if (!ok) throw new Error('partial export dialog did not open');
}

export async function dialogSnapshot(page) {
  return page.evaluate(`(() => {
    const dialog = document.querySelector('.export-confirm');
    if (!dialog) return null;
    return {
      title: dialog.querySelector('#export-confirm-title')?.textContent || '',
      subtitle: dialog.querySelector('#export-confirm-subtitle')?.textContent || '',
      message: dialog.querySelector('#export-confirm-message')?.textContent || '',
      role: dialog.getAttribute('role'),
      modal: dialog.getAttribute('aria-modal'),
      labelledby: dialog.getAttribute('aria-labelledby'),
      describedby: dialog.getAttribute('aria-describedby'),
      focus: document.activeElement?.id || '',
      copy: Boolean(document.getElementById('export-confirm-copy')),
      groups: Array.from(dialog.querySelectorAll('.export-confirm-group')).map((group) => ({
        title: group.querySelector('.export-confirm-group-title')?.textContent || '',
        paths: Array.from(group.querySelectorAll('.export-confirm-paths li')).map((item) => item.textContent || ''),
        hint: group.querySelector('.export-confirm-hint')?.textContent || '',
        infoId: group.querySelector('.export-confirm-info')?.id || '',
      })),
    };
  })()`);
}

export async function installClipboardMock(page, { fail = false } = {}) {
  await page.evaluate(`(() => {
    window.__copied = '';
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => { ${fail ? "throw new Error('clipboard denied');" : 'window.__copied = text;'} } },
      });
    } catch { /* keep the real clipboard */ }
    ${fail ? 'document.execCommand = () => false;' : ''}
  })()`);
}

export async function waitForToast(page, text, timeout = 5000) {
  return page.waitFor(`document.getElementById('mirador-toast')?.textContent === ${JSON.stringify(text)}`, timeout);
}

/** Record same-page network requests (only one capture per page at a time). */
export async function captureRequests(page) {
  const urls = [];
  page.cdp.on('Network.requestWillBeSent', (params, sessionId) => {
    if (sessionId === page.sessionId) urls.push(params.request.url);
  });
  await page.send('Network.enable');
  return urls;
}

/** Parse `var __MIRADOR_PAGES_LIST = [...]` from the exported HTML. */
export function parseRuntimePages(html) {
  const marker = 'var __MIRADOR_PAGES_LIST = ';
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const arrayStart = start + marker.length;
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = arrayStart; index < html.length; index += 1) {
    const ch = html[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"') { quote = ch; continue; }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return JSON.parse(html.slice(arrayStart, index + 1));
      }
    }
  }
  return null;
}

/** Link label → href read from a file:// exported document. */
export async function exportLinks(page) {
  return page.evaluate(`(() => Object.fromEntries(Array.from(document.querySelectorAll('a[href]')).map((a) => [a.textContent.trim(), a.getAttribute('href')])))()`);
}

// ---------------------------------------------------------------------------
// Minimal stored-ZIP writer / reader (no external tools).
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function writeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

export function readZip(buffer) {
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) { eocd = index; break; }
  }
  if (eocd < 0) throw new Error('zip EOCD not found');
  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('bad central directory');
    const method = buffer.readUInt16LE(cursor + 10);
    const compressed = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressed);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`unsupported zip method ${method} for ${name}`);
    entries.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Tiny cross-origin image server: /ok.png has CORS, /nocors.png does not. */
export function startImageOrigin(imageBytes) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const ok = req.url === '/ok.png';
      if (!ok && req.url !== '/nocors.png') {
        res.writeHead(404, { connection: 'close' });
        res.end('missing');
        return;
      }
      const headers = { 'content-type': 'image/png', 'content-length': imageBytes.length, connection: 'close' };
      if (ok) headers['access-control-allow-origin'] = '*';
      res.writeHead(200, headers);
      res.end(imageBytes);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
      });
    });
  });
}

export async function fixtureBytes(ctx, name) {
  return readFile(join(ctx.fixtureRoot, name));
}
