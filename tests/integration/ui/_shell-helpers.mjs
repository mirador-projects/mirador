// Shared browser helpers for the UI shell integration scenarios.
//
// Scenarios use the real binary + real headless Chrome. Geometry helpers read
// computed styles and bounding boxes; interactions go through CDP input events
// (mouse/keyboard/touch) so hit-testing and the browser-generated click path
// are exercised.
import { sleep } from '../../support/harness.mjs';

export const near = (actual, expected, tolerance = 1) => Math.abs(actual - expected) <= tolerance;

/** Poll a page expression from Node (for timing bounds and state changes). */
export async function waitUntil(page, expression, { timeout = 4000, interval = 35 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(`Boolean(${expression})`)) return true;
    } catch { /* navigation or transient DOM */ }
    await sleep(interval);
  }
  return false;
}

/** Wait until the TOC island has mounted and finished its 240ms fade-in. */
export async function waitTocSettled(page, timeout = 5000) {
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('toc')`, timeout);
  if (!mounted) return false;
  await page.waitFor(
    `(() => { const el = document.getElementById('toc-island'); return !el || el.getAnimations().length === 0; })()`,
    timeout,
  );
  await page.waitFor(
    `(() => { const el = document.getElementById('toc-island'); return !el || getComputedStyle(el).opacity === '1'; })()`,
    timeout,
  );
  return true;
}

/** Wait until a named island is recorded as mounted. */
export async function waitIsland(page, name, timeout = 5000) {
  return page.waitFor(`window.__miradorIslands?.mounted.includes('${name}')`, timeout);
}

export async function rectOf(page, selector) {
  return page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      width: r.width, height: r.height,
      display: cs.display, position: cs.position, overflowY: cs.overflowY,
      opacity: Number.parseFloat(cs.opacity),
    };
  })()`);
}

export async function pointOf(page, selector, index = 0) {
  return page.evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      width: r.width, height: r.height,
    };
  })()`);
}

export async function moveMouse(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
}

/** Real mouse move + press + release at a selector's center. */
export async function realClick(page, selector, index = 0) {
  const point = await pointOf(page, selector, index);
  if (!point) throw new Error(`realClick: missing ${selector}[${index}]`);
  await moveMouse(page, point.x, point.y);
  await page.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1,
  });
  await page.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1,
  });
  return point;
}

export async function pressKey(page, key, code = key) {
  const map = { Enter: 13, Escape: 27, Tab: 9, ' ': 32 };
  const vk = map[key] || 0;
  await page.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
  });
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
  });
}

export async function pressEscape(page) {
  await pressKey(page, 'Escape', 'Escape');
}

export async function tapPoint(page, x, y) {
  await page.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x, y, id: 1, force: 1 }],
  });
  await sleep(50);
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(120);
}

export async function tapSelector(page, selector, index = 0) {
  const point = await pointOf(page, selector, index);
  if (!point) throw new Error(`tapSelector: missing ${selector}[${index}]`);
  await tapPoint(page, point.x, point.y);
  return point;
}

export async function setTouch(page, enabled) {
  const params = enabled ? { enabled: true, maxTouchPoints: 1 } : { enabled: false };
  await page.send('Emulation.setTouchEmulationEnabled', params);
}

export async function wheel(page, x, y, deltaY, deltaX = 0) {
  await page.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x, y, deltaX, deltaY,
  });
}

/** Accessible label list + action ids/hrefs of the current page's island head. */
export async function islandHeadState(page) {
  return page.evaluate(`(() => {
    const head = document.querySelector('.island-head');
    if (!head) return null;
    const actions = Array.from(document.querySelectorAll('.island-actions .action')).map((el) => ({
      label: el.textContent.trim(),
      tip: el.getAttribute('data-tip'),
      id: el.id || '',
      href: el.getAttribute('href') || '',
      aria: el.getAttribute('aria-label') || '',
    }));
    const meta = Array.from(document.querySelectorAll('.island-meta .island-meta-item')).map((el) => ({
      text: el.textContent.trim(),
      cls: el.className,
      icon: el.getAttribute('data-icon') || '',
      width: el.getBoundingClientRect().width,
      visible: el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none',
      parent: el.parentElement?.className || '',
    }));
    const more = head.querySelector('.island-more .more-btn');
    const info = head.querySelector('.island-meta-menu .more-btn');
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { left: r.left, top: r.top, width: r.width, height: r.height, display: cs.display };
    };
    return {
      className: head.className,
      height: head.getBoundingClientRect().height,
      actions,
      meta,
      more: rect(more),
      info: rect(info),
      moreLabel: more ? getComputedStyle(more.querySelector('.more-label')).display : null,
      infoLabel: info ? getComputedStyle(info.querySelector('.more-label')).display : null,
      morePanelHidden: head.querySelector('.island-more .more-panel')?.hidden ?? null,
      infoPanelHidden: head.querySelector('.island-meta-menu .meta-panel')?.hidden ?? null,
      metaParent: document.querySelector('.island-meta')?.parentElement?.className || '',
    };
  })()`);
}

/** Current TOC surface state for the active viewport width. */
export async function tocState(page) {
  return page.evaluate(`(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        width: r.width, height: r.height, display: cs.display,
        visibility: cs.visibility, position: cs.position,
      };
    };
    const island = document.getElementById('toc-island');
    return {
      island: rect('#toc-island'),
      rail: rect('.toc-rail'),
      inline: rect('.toc-inline'),
      totop: rect('.totop'),
      tocTop: rect('.toc-top'),
      railBtn: rect('.toc-rail-btn'),
      ticks: rect('.toc-ticks'),
      links: document.querySelectorAll('#toc-island .toc-link').length,
      inlineLinks: document.querySelectorAll('.toc-inline .toc-link').length,
      tickCount: document.querySelectorAll('.toc-tick').length,
      hasToc: document.body.dataset.hasToc || null,
      shellClass: document.querySelector('.shell')?.className || '',
      shellNoToc: document.querySelector('.shell')?.classList.contains('no-toc') || false,
      tocRailHidden: document.getElementById('toc-rail')?.hidden ?? null,
      slotHidden: document.getElementById('toc-slot')?.hidden ?? null,
      totopDisplay: document.querySelector('.totop') ? getComputedStyle(document.querySelector('.totop')).display : null,
      totopInlineRight: document.querySelector('.totop')?.style.right || '',
      animationName: island ? getComputedStyle(island).animationName : null,
      animationDuration: island ? getComputedStyle(island).animationDuration : null,
    };
  })()`);
}

/** Check that the document itself does not scroll horizontally. */
export async function noHorizontalOverflow(page) {
  return page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
}

/** Read horizontal geometry of the fixed shell for a viewport. */
export async function shellGeometry(page) {
  return page.evaluate(`(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const card = document.querySelector('.content-card');
    const html = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      htmlOverflowY: html.overflowY,
      htmlOverflowX: html.overflowX,
      bodyOverflowY: body.overflowY,
      bodyHeight: document.body.getBoundingClientRect().height,
      app: box('.app'),
      topbar: box('.topbar'),
      gap: box('.gap-crumb'),
      card: box('.content-card'),
      tocRail: box('.toc-rail'),
      tocIsland: box('#toc-island'),
      prose: box('.markdown-body'),
      dirList: box('.dir-list'),
      searchInner: box('.search-head .head-inner'),
      searchBody: box('.search-page-body, .page-body'),
      cardOverflowY: card ? getComputedStyle(card).overflowY : null,
      cardOverscrollY: card ? getComputedStyle(card).overscrollBehaviorY : null,
      cardOverscrollX: card ? getComputedStyle(card).overscrollBehaviorX : null,
      cardScrollHeight: card ? card.scrollHeight : null,
      cardClientHeight: card ? card.clientHeight : null,
      cardScrollTop: card ? card.scrollTop : null,
      windowScrollY: window.scrollY,
      readWidth: html.getPropertyValue('--read-width').trim(),
      docGroup: html.getPropertyValue('--doc-group').trim(),
      hasCardScrollbarClass: document.body.classList.contains('has-card-scrollbar'),
    };
  })()`);
}

/** Seed localStorage on a page's current origin before navigating. */
export async function seedStorage(page, values) {
  await page.evaluate(`(() => {
    const values = ${JSON.stringify(values)};
    for (const [key, value] of Object.entries(values)) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  })()`);
}
