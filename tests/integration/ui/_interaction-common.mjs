// Shared helpers for the UI interaction integration scenarios (UI-06..UI-11).
// Underscore prefix keeps this helper out of the runner/feature-map discovery.
import http from 'node:http';
import { sleep } from '../../support/harness.mjs';

export { sleep };

/** Press a single key through CDP so native button/anchor activation runs. */
export async function press(page, key) {
  if (key === 'Enter') {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  } else if (key === ' ') {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
  } else {
    const code = key === 'Escape' ? 'Escape' : key;
    const vk = key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0;
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }
}

/** Native element click evaluated in the page. */
export async function click(page, selector) {
  return page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
}

/** Real pointer click through CDP at viewport coordinates. */
export async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

/** Append one or more probe anchors/forms to the document body. */
export async function inject(page, html) {
  await page.evaluate(`(() => { const host = document.createElement('div'); host.id = 'probe-host'; host.innerHTML = ${JSON.stringify(html)}; document.body.appendChild(host); })()`);
}

/** Raw HTTP request (no automatic decompression) for header/compression checks. */
export function rawRequest(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { headers: { 'accept-encoding': 'identity', ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Collect same-page CDP network request URLs. Only one handler per CDP method
 * is kept by the harness, so capture one page at a time.
 */
export async function captureRequests(page) {
  const urls = [];
  page.cdp.on('Network.requestWillBeSent', (params, sessionId) => {
    if (sessionId === page.sessionId) urls.push(params.request.url);
  });
  await page.send('Network.enable');
  return urls;
}

/** Fire a synthetic click event without invoking the anchor default action. */
export async function jsClickNoNavigate(page, selector) {
  await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    return true;
  })()`);
}

/** Read the shared loading recorder's persisted log after navigation. */
export async function loadingShows(log) {
  return log.events.filter((event) => event.type === 'show');
}

/** Start a tiny external HTTP origin that answers slowly (not intercepted). */
export function startSlowExternal(delayMs = 450) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
        res.end('<!doctype html><title>external</title><h1>external</h1>');
      }, delayMs);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/slow`,
        close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
      });
    });
  });
}
