// Headless Chrome/CDP, page lifecycle, downloads and loading-overlay probes.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep } from './common.mjs';

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find((path) => existsSync(path)) || null;
}

/** Open a CDP page with a fixed viewport and always close it. */
export async function withPage(browser, fn, { width = 1440, height = 900 } = {}) {
  const page = await browser.openPage();
  try {
    await page.setViewport(width, height);
    return await fn(page);
  } finally {
    await page.close();
  }
}

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  static async connect(wsUrl) {
    const cdp = new CDP(wsUrl);
    cdp.ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      cdp.ws.addEventListener('open', resolve, { once: true });
      cdp.ws.addEventListener('error', reject, { once: true });
    });
    cdp.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && cdp.pending.has(message.id)) {
        const { resolve, reject } = cdp.pending.get(message.id);
        cdp.pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
        else resolve(message.result);
        return;
      }
      const handler = cdp.listeners.get(message.method);
      if (handler) handler(message.params, message.sessionId);
    });
    return cdp;
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(method, handler) { this.listeners.set(method, handler); }
  close() { try { this.ws.close(); } catch { /* closed */ } }
}

class BrowserPage {
  constructor(cdp, sessionId) {
    this.cdp = cdp;
    this.sessionId = sessionId;
  }
  send(method, params = {}) { return this.cdp.send(method, params, this.sessionId); }
  async goto(url) {
    await this.send('Page.enable');
    await this.send('Page.navigate', { url });
    const ok = await this.waitFor('document.readyState === "complete"', 8000);
    if (!ok) throw new Error(`navigation timeout: ${url}`);
    await sleep(120);
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    }
    return result.result?.value;
  }
  async waitFor(expression, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(`Boolean(${expression})`)) return true;
      } catch { /* page may still be loading */ }
      await sleep(30);
    }
    return false;
  }
  /** Strict wait: throws on timeout so a prerequisite can never fail silently. */
  async mustWaitFor(expression, timeoutMs = 3000, label = '') {
    const ok = await this.waitFor(expression, timeoutMs);
    if (!ok) {
      throw new Error(`waitFor timeout${label ? `: ${label}` : ''} after ${timeoutMs}ms: ${expression}`);
    }
    return true;
  }
  async reload() {
    await this.send('Page.enable');
    await this.send('Page.reload', { ignoreCache: true });
    const ok = await this.waitFor('document.readyState === "complete"', 8000);
    if (!ok) throw new Error('reload timeout');
    await sleep(120);
  }
  async html() { return this.evaluate('document.documentElement.outerHTML'); }
  async screenshot(path) {
    await this.send('Page.enable');
    const result = await this.send('Page.captureScreenshot', { format: 'png' });
    if (path) await writeFile(path, Buffer.from(result.data, 'base64'));
    return result.data;
  }
  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 480 });
  }
  async close() {
    try { await this.send('Page.close'); } catch { /* ignore */ }
  }
}

export async function launchBrowser({ ignoreCertificateErrors = false } = {}) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome/Chromium not found; set CHROME=/path/to/chrome');
  const profile = await mkdtemp(join(tmpdir(), 'mirador-chrome-'));
  // Keep browser-triggered downloads out of the user's real Downloads folder.
  // The directory is removed when the browser closes (set
  // MIRADOR_KEEP_DOWNLOADS=1 to retain it for debugging).
  const downloadsDir = await mkdtemp(join(tmpdir(), 'mirador-chrome-downloads-'));
  const headless = process.env.CHROME_HEADLESS_FLAG || '--headless=new';
  const child = spawn(chrome, [
    headless, '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    ...(ignoreCertificateErrors ? ['--ignore-certificate-errors'] : []),
    // Linux 容器里的 headless Chrome 默认没有指针设备，会报告 (hover: none) /
    // (pointer: coarse)，使依赖 @media (hover: hover) 的真实桌面悬停样式无法测试。
    // 与 Playwright 一样声明一个可悬停的细指针；触摸测试仍可显式启 touch emulation。
    '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2',
    '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`Chrome did not expose DevTools:\n${buffer}`)), 30000);
    child.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once('error', (error) => { clearTimeout(timer); reject(new Error(`Chrome failed to start: ${error.message}`)); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited early (${code}):\n${buffer}`)); });
  });
  const cdp = await CDP.connect(wsUrl);
  let browserDownloadBehavior = false;
  try {
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadsDir,
      eventsEnabled: false,
    });
    browserDownloadBehavior = true;
  } catch {
    // Older Chromium builds only support the per-page command; apply it in
    // openPage below.
  }
  const openPage = async () => {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new BrowserPage(cdp, sessionId);
    if (!browserDownloadBehavior) {
      await page.send('Page.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadsDir,
      });
    }
    return page;
  };
  const close = async () => {
    cdp.close();
    try { child.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(resolve, 1500);
    });
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    if (process.env.MIRADOR_KEEP_DOWNLOADS === '1') {
      console.error(`[browser downloads retained] ${downloadsDir}`);
    } else {
      await rm(downloadsDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    }
  };
  return { openPage, close, downloadsDir };
}

/**
 * Add artificial network latency so a document navigation stays in flight long
 * enough for the delayed loading overlay to appear. Pass 0 to disable.
 */
export async function setNetworkLatency(page, latencyMs) {
  await page.send('Network.enable');
  await page.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: latencyMs,
    downloadThroughput: latencyMs > 0 ? 20 * 1024 * 1024 : -1,
    uploadThroughput: latencyMs > 0 ? 20 * 1024 * 1024 : -1,
  });
}

/**
 * Record loading-overlay lifecycle events on the page and persist them to
 * sessionStorage on pagehide. CDP Runtime.evaluate is deferred while a document
 * navigation is pending, so navigation tests with network latency read this log
 * after the destination page loads. Each show event captures the card text,
 * ARIA role/live attributes, scene presence/animation and geometry. The old
 * spinner fields stay for compatibility (they are false/empty after the
 * per-function scene migration).
 */
export async function installLoadingRecorder(page) {
  await page.evaluate(`(() => {
    const events = [];
    let shown = null;
    let settleTimer = 0;
    const snapshot = () => {
      const overlay = document.querySelector('.loading-overlay');
      if (!overlay) return null;
      const card = overlay.querySelector('.loading-card');
      const rect = card?.getBoundingClientRect();
      const overlayRect = overlay.getBoundingClientRect();
      const stageEl = card?.querySelector('.loading-stage');
      const sceneEl = stageEl?.querySelector('.scene');
      const sceneParts = sceneEl ? Array.from(sceneEl.querySelectorAll('*')) : [];
      return {
        t: Math.round(performance.now()),
        text: (card?.textContent || '').trim(),
        role: card?.getAttribute('role') || '',
        live: card?.getAttribute('aria-live') || '',
        stage: !!stageEl,
        scene: stageEl?.dataset.scene || '',
        detail: card?.querySelector('.loading-detail')?.textContent || '',
        tone: overlay.dataset.tone || '',
        spinner: !!card?.querySelector('.loading-spinner'),
        sceneAnimation: sceneEl ? getComputedStyle(sceneEl).animationName : '',
        sceneAnimations: sceneParts
          .map((part) => getComputedStyle(part).animationName)
          .filter((name) => name && name !== 'none'),
        sceneVisible: sceneParts.filter(
          (part) => Number.parseFloat(getComputedStyle(part).opacity) > 0.05,
        ).length,
        dock: overlay.dataset.dock || '',
        position: getComputedStyle(overlay).position,
        overlayAnimation: getComputedStyle(overlay).animationName,
        cardAnimation: card ? getComputedStyle(card).animationName : '',
        spinnerAnimation: card?.querySelector('.loading-spinner')
          ? getComputedStyle(card.querySelector('.loading-spinner')).animationName
          : '',
        overlayOpacity: getComputedStyle(overlay).opacity,
        full: Math.abs(overlayRect.width - innerWidth) <= 1 && Math.abs(overlayRect.height - innerHeight) <= 1,
        card: rect ? {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          left: Math.round(rect.left),
          top: Math.round(rect.top),
        } : null,
        viewport: { width: innerWidth, height: innerHeight },
      };
    };
    const record = () => {
      const state = snapshot();
      if (state && !shown) {
        shown = state;
        const event = { type: 'show', ...state };
        events.push(event);
        // The scrim/card entry animations start at opacity 0 and a 6px offset;
        // record a settled snapshot once they finish for geometry assertions.
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          settleTimer = 0;
          const settled = snapshot();
          if (settled) {
            event.settled = settled;
            persist();
          }
        }, 260);
      } else if (!state && shown) {
        shown = null;
        events.push({ type: 'hide', t: Math.round(performance.now()) });
        persist();
      }
    };
    const persist = () => {
      try { sessionStorage.setItem('__loadingEvents', JSON.stringify(events)); } catch { /* ignore */ }
    };
    const observer = new MutationObserver(record);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('pagehide', () => {
      record();
      events.push({
        type: 'pagehide',
        t: Math.round(performance.now()),
        overlay: document.querySelector('.loading-overlay') ? 'present' : 'absent',
      });
      persist();
    });
    window.addEventListener('pageshow', (event) => {
      events.push({
        type: 'pageshow',
        t: Math.round(performance.now()),
        persisted: Boolean(event.persisted),
        overlay: document.querySelector('.loading-overlay') ? 'present' : 'absent',
      });
      persist();
    });
    try {
      sessionStorage.removeItem('__loadingEvents');
      sessionStorage.removeItem('__loadingClickAt');
    } catch { /* ignore */ }
    persist();
  })()`);
}

/** Read the loading lifecycle log persisted by installLoadingRecorder(). */
export async function readLoadingEvents(page) {
  return page.evaluate(`(() => {
    try {
      return {
        events: JSON.parse(sessionStorage.getItem('__loadingEvents') || '[]'),
        clickAt: Number(sessionStorage.getItem('__loadingClickAt') || '0'),
      };
    } catch {
      return { events: [], clickAt: 0 };
    }
  })()`);
}
