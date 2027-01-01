import { MAX_AREA, MAX_SCALE, MAX_SIDE, abortError, throwIfAborted } from './base';
import { collectCss, paletteFor } from './css';
import { embeddedExportFontFaces, needsItalicFont, needsMonoFont } from './fonts';
import { resolvedPalette } from '../../theme';
import { expandTablesForImage, layoutMarkdownTables } from '../../table-layout';
import { DATA_ATTRS, DOM_SELECTORS } from '../../contracts/dom';


function imageLabel(img: HTMLImageElement): string {
  return img.getAttribute('src') || img.getAttribute('alt') || '未命名图片';
}

export async function waitForImages(
  root: HTMLElement,
  options: { signal?: AbortSignal; onWait?: (label: string) => void } = {},
): Promise<string[]> {
  const { signal, onWait } = options;
  const images = Array.from(root.querySelectorAll('img'));
  if (images.length === 0) return [];
  throwIfAborted(signal);
  const pending = images.filter((img) => !img.complete);
  const updateWait = (): void => {
    const first = images.find((img) => pending.includes(img));
    if (!first) return;
    onWait?.(`等待图片：${imageLabel(first)}（${images.indexOf(first) + 1}/${images.length}）`);
  };
  updateWait();
  if (pending.length > 0) {
    await new Promise<void>((resolve, reject) => {
      let remaining = pending.length;
      let settled = false;
      const listeners: Array<{ img: HTMLImageElement; handler: () => void }> = [];
      const finish = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        for (const { img, handler } of listeners) {
          img.removeEventListener('load', handler);
          img.removeEventListener('error', handler);
        }
        if (error) reject(error);
        else resolve();
      };
      const onAbort = (): void => finish(abortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      for (const img of pending) {
        const handler = (): void => {
          const index = pending.indexOf(img);
          if (index >= 0) pending.splice(index, 1);
          remaining -= 1;
          if (remaining <= 0) {
            finish();
            return;
          }
          updateWait();
        };
        listeners.push({ img, handler });
        img.addEventListener('load', handler, { once: true });
        img.addEventListener('error', handler, { once: true });
      }
    });
  }
  throwIfAborted(signal);
  return images
    .filter((img) => !img.complete || !img.naturalWidth || !img.naturalHeight)
    .map(imageLabel);
}

function inlineImages(source: HTMLElement, clone: HTMLElement): void {
  const originals = Array.from(source.querySelectorAll('img'));
  const copies = Array.from(clone.querySelectorAll('img'));
  originals.forEach((img, index) => {
    const copy = copies[index];
    if (!copy || !img.complete || !img.naturalWidth || !img.naturalHeight) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(img, 0, 0);
      copy.removeAttribute('srcset');
      copy.src = canvas.toDataURL('image/png');
    } catch {
      // Keep the original source; the renderer will simply skip it.
    }
  });
}

function loadImage(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('无法渲染导出图像'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export function safeName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return cleaned || 'document';
}

const DONE_MS = 500;
const doneTimers = new WeakMap<HTMLElement, number>();

/// Swap the action icon to a check, disable it briefly, then restore it.
/// The short lock prevents a second click/tap from firing the same action.
export function flashDone(target: HTMLElement): void {
  if (target.classList.contains('is-done')) return;
  const icon = target.querySelector<HTMLElement>(DOM_SELECTORS.icon);
  if (!icon) return;
  if (!target.getAttribute(DATA_ATTRS.originalIcon)) target.setAttribute(DATA_ATTRS.originalIcon, icon.getAttribute(DATA_ATTRS.icon) || '');
  icon.setAttribute(DATA_ATTRS.icon, 'check');
  target.classList.add('is-done');
  if (target instanceof HTMLButtonElement) {
    target.disabled = true;
  } else {
    target.setAttribute('aria-disabled', 'true');
  }
  const existing = doneTimers.get(target);
  if (existing) window.clearTimeout(existing);
  const timer = window.setTimeout(() => {
    const current = target.querySelector<HTMLElement>(DOM_SELECTORS.icon);
    if (current && target.getAttribute(DATA_ATTRS.originalIcon)) current.setAttribute(DATA_ATTRS.icon, target.getAttribute(DATA_ATTRS.originalIcon) || '');
    target.classList.remove('is-done');
    target.removeAttribute('aria-disabled');
    if (target instanceof HTMLButtonElement) target.disabled = false;
    target.removeAttribute(DATA_ATTRS.originalIcon);
    doneTimers.delete(target);
  }, DONE_MS);
  doneTimers.set(target, timer);
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  clickDownloadLink(link);
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Click a synthetic download anchor without letting the event reach the
 * shared dismiss stack: the body-level anchor is not inside the menu that
 * started the export, so a bubbling click would be treated as an outside
 * click and close that menu. A window capture listener swallows propagation
 * while the anchor's default download action still runs. The listener is
 * removed in `finally` so overridden `HTMLAnchorElement.prototype.click`
 * probes never leave a stale one behind.
 */
export function clickDownloadLink(link: HTMLAnchorElement): void {
  const swallow = (event: Event): void => {
    event.stopPropagation();
  };
  window.addEventListener('click', swallow, true);
  try {
    link.click();
  } finally {
    window.removeEventListener('click', swallow, true);
  }
}

interface Rendered {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  background: string;
}

export type Progress = (value: number, label: string, options?: { indeterminate?: boolean }) => void;

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else window.setTimeout(resolve, 0);
  });

async function renderCanvas(
  article: HTMLElement,
  theme: 'light' | 'dark',
  maxScale: number,
  progress: Progress,
  options: { signal?: AbortSignal; confirmMissing?: (missing: string[]) => Promise<boolean> } = {},
): Promise<Rendered> {
  const { signal, confirmMissing } = options;
  throwIfAborted(signal);
  progress(0.02, '准备字体');
  await document.fonts.ready;
  throwIfAborted(signal);
  layoutMarkdownTables(article);
  progress(0.04, '等待图片');
  const missing = await waitForImages(article, {
    signal,
    onWait: (label) => progress(0.04, label),
  });
  if (missing.length > 0 && confirmMissing) {
    const proceed = await confirmMissing(missing);
    throwIfAborted(signal);
    if (!proceed) throw abortError();
  }
  throwIfAborted(signal);

  const rect = article.getBoundingClientRect();
  let width = Math.ceil(rect.width);
  if (!width) throw new Error('正文为空');

  progress(0.08, '复制正文');
  const clone = article.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(DOM_SELECTORS.exportRemovableChrome).forEach((node) => node.remove());
  inlineImages(article, clone);
  clone.style.maxWidth = 'none';
  clone.style.width = `${width}px`;
  clone.style.margin = '0';
  clone.style.background = 'transparent';
  clone.style.color = 'inherit';

  // 用真实 DOM 量克隆后的高度：原 article 位于 .doc-prose 内（padding-bottom:0），
  // 克隆体在导出 wrapper 中会套用基础 .markdown-body 的 padding，且末尾外边距不再
  // 折叠；继续用 article.scrollHeight 会在底部裁掉最后几行。
  progress(0.12, '测量高度');
  const measureHost = document.createElement('div');
  measureHost.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;';
  measureHost.appendChild(clone);
  document.body.appendChild(measureHost);
  width = Math.max(width, expandTablesForImage(clone, width));
  const height = Math.ceil(clone.getBoundingClientRect().height);
  measureHost.removeChild(clone);
  measureHost.remove();
  if (!height) throw new Error('正文为空');

  const limit = Math.min(
    maxScale,
    MAX_SIDE / width,
    MAX_SIDE / height,
    Math.sqrt(MAX_AREA / (width * height)),
  );
  const scale = Math.floor(limit * 2) / 2;
  if (!Number.isFinite(scale) || scale < 1) {
    throw new Error('文档过长');
  }

  progress(0.16, '收集样式');
  const fontFaces = await embeddedExportFontFaces(needsItalicFont(article), needsMonoFont(article));
  throwIfAborted(signal);
  const style = document.createElement('style');
  style.textContent = `${fontFaces}\n${collectCss()}`;

  const wrapper = document.createElement('div');
  wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const bodyFont = getComputedStyle(document.body).font;
  const paletteVars = paletteFor(theme, resolvedPalette());
  const background = theme === 'dark' ? '#111317' : '#ffffff';
  wrapper.setAttribute(
    'style',
    `width:${width}px;background:${background};color:var(--fg);font:${bodyFont};${paletteVars}`,
  );
  wrapper.appendChild(style);
  wrapper.appendChild(clone);

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(wrapper)}` +
    `</foreignObject></svg>`;
  progress(0.26, '绘制画布');
  await nextFrame();
  throwIfAborted(signal);
  const image = await loadImage(svg);
  throwIfAborted(signal);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建画布');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.drawImage(image, 0, 0);
  progress(0.5, '排版分页');
  await nextFrame();
  throwIfAborted(signal);

  return { canvas, width, height, background };
}

export async function renderPng(
  article: HTMLElement,
  name: string,
  progress: Progress,
  options: { signal?: AbortSignal; confirmMissing?: (missing: string[]) => Promise<boolean> } = {},
): Promise<void> {
  const { signal } = options;
  const { canvas } = await renderCanvas(article, 'light', MAX_SCALE, progress, options);
  throwIfAborted(signal);
  progress(0.9, '编码图片');
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  throwIfAborted(signal);
  if (!blob) throw new Error('无法生成图片');
  download(blob, `${safeName(name)}.png`);
}