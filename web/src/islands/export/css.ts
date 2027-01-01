/** Stylesheet collection, theme filtering and CSS resource rewriting for export. */
import {
  abortError, reserveExportBytes, throwIfAborted,
  type ExportBudget, type ExportTask,
} from './base';
import { recordResourceFailure, type ExportIssues } from './issues';
import { fetchResourceResult, resolveHttpUrl } from './resources';

export function collectCss(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        // 站点字体 URL 在 data: SVG 里不可用，由 embeddedExportFontFaces() 换成 data URI。
        if (rule instanceof CSSFontFaceRule) continue;
        parts.push(rule.cssText);
      }
    } catch {
      // Cross-origin stylesheets are not used by mirador.
    }
  }
  return parts.join('\n');
}

export function paletteFor(theme: 'light' | 'dark', palette: string): string {
  const vars: string[] = [];
  const want = (selector: string): boolean => {
    const text = selector.replace(/\s+/g, ' ');
    const paletteMatch = /\[data-palette=["']?([\w-]+)/.exec(text);
    const selectorPalette = paletteMatch ? paletteMatch[1] : null;
    if (selectorPalette && selectorPalette !== palette) return false;
    const isRoot = text === ':root';
    const isDark =
      text.includes('[data-theme="dark"]') ||
      text.includes(':not([data-theme="light"])');
    if (theme === 'dark') {
      if (isRoot) return true;
      if (selectorPalette === palette) return true;
      return isDark && selectorPalette === null;
    }
    if (isDark) return false;
    if (isRoot) return true;
    return selectorPalette === palette;
  };
  const walk = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        if (/prefers-color-scheme:\s*dark/.test(rule.media.mediaText) && theme === 'dark') {
          walk(rule.cssRules);
        }
        continue;
      }
      if (!(rule instanceof CSSStyleRule) || !want(rule.selectorText)) continue;
      for (let index = 0; index < rule.style.length; index += 1) {
        const name = rule.style.item(index);
        if (name.startsWith('--')) vars.push(`${name}:${rule.style.getPropertyValue(name)}`);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // 跨域样式表用不到。
    }
  }
  // 浅色基础 token 在前，当前色板与深色覆盖在后。
  return vars.length > 0 ? `${vars.join(';')};` : '';
}
export type ExportTheme = 'light' | 'dark';

export interface CssFilter {
  root: HTMLElement;
  theme: ExportTheme;
  palette: string;
}

export const DYNAMIC_PSEUDO =
  /:(hover|focus-visible|focus-within|focus|active|visited|target|checked|disabled|enabled|indeterminate|valid|invalid|required|optional|read-only|read-write|placeholder-shown|autofill|link|any-link|default|fullscreen|user-invalid|user-valid)(?![-\w])(?:\([^)]*\))?/gi;
export const PSEUDO_ELEMENT =
  /::[\w-]+(?:\([^)]*\))?|:(before|after|first-line|first-letter)\b/gi;

/// 选择器可能带顶层逗号，但 :is()/:not() 内部也会出现逗号。
export function splitSelectorList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === quote && text[index - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

/// 只命中 html/body/:root 本身的选择器（不含后代/子元素组合）。
export function isRootSelector(selector: string): boolean {
  const text = selector.trim();
  if (!/^(?::root|html|body)(?=$|[.#[:])/.test(text)) return false;
  let depth = 0;
  let quote = '';
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === quote && text[index - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (depth === 0 && (/\s/.test(ch) || ch === '>' || ch === '+' || ch === '~')) return false;
  }
  return true;
}

export function rootSelectorAllowed(selector: string, filter: CssFilter): boolean {
  const base = selector.replace(/:not\([^)]*\)/g, '');
  const style = /\[data-style=["']?([\w-]+)/.exec(base);
  if (style && style[1] !== 'material') return false;
  const theme = /\[data-theme=["']?([\w-]+)/.exec(base);
  if (theme && theme[1] !== filter.theme) return false;
  const palette = /\[data-palette=["']?([\w-]+)/.exec(base);
  if (palette && palette[1] !== filter.palette) return false;
  return true;
}

export function selectorMatches(selector: string, root: HTMLElement): boolean {
  const cleaned = selector.replace(PSEUDO_ELEMENT, '').replace(DYNAMIC_PSEUDO, '').trim();
  if (!cleaned) return false;
  try {
    return root.matches(cleaned) || root.querySelector(cleaned) !== null;
  } catch {
    // 旧内核不认识的选择器保留下来，交给浏览器自己忽略。
    return true;
  }
}

export function keepExportRule(selectorText: string, filter: CssFilter): boolean {
  return splitSelectorList(selectorText).some((selector) => {
    if (isRootSelector(selector)) return rootSelectorAllowed(selector, filter);
    // 屏幕列宽规则来自共享的 table-layout；导出时表格可能还没算过列宽，
    // 这些选择器仍要保留，交给导出页里的同一份运行时生效。
    if (selector.includes('[data-table-')) return true;
    // Copy feedback rules describe states that do not exist in the static
    // template yet; keep them so the inline copy script can animate.
    if (selector.includes('[data-copy-state')) return true;
    return selectorMatches(selector, filter.root);
  });
}

/// 导出 HTML 用的样式：跳过 `@media print`，并按导出正文与当前主题裁剪规则。
export function collectExportCss(filter: CssFilter): string {
  const collect = (rules: CSSRuleList, includeAll = false): string[] => {
    const parts: string[] = [];
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        const media = rule.media.mediaText;
        if (/print/i.test(media)) {
          // 打印规则整段复用站点样式（PDF、离线 HTML、离线包和单文件导出一致），
          // 不再在导出侧手写一份表格兜底。
          const inner = collect(rule.cssRules, true);
          if (inner.length > 0) parts.push(`@media ${media} {\n${inner.join('\n')}\n}`);
          continue;
        }
        if (/prefers-color-scheme:\s*dark/i.test(media) && filter.theme !== 'dark') continue;
        const inner = collect(rule.cssRules, includeAll);
        if (inner.length > 0) parts.push(`@media ${media} {\n${inner.join('\n')}\n}`);
        continue;
      }
      if (rule instanceof CSSSupportsRule) {
        const inner = collect(rule.cssRules, includeAll);
        if (inner.length > 0) parts.push(`@supports ${rule.conditionText} {\n${inner.join('\n')}\n}`);
        continue;
      }
      if (rule instanceof CSSFontFaceRule) continue;
      if (rule instanceof CSSStyleRule) {
        if (includeAll || keepExportRule(rule.selectorText, filter)) parts.push(rule.cssText);
        continue;
      }
      if (rule.cssText) parts.push(rule.cssText);
    }
    return parts;
  };

  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    parts.push(...collect(rules));
  }
  return parts.join('\n');
}

export function reserveCssResult(budget: ExportBudget, before: number, css: string): boolean {
  const alreadyReserved = Math.max(0, budget.used - before);
  const total = new TextEncoder().encode(css).length;
  const extra = Math.max(0, total - alreadyReserved);
  if (!reserveExportBytes(budget, extra)) {
    budget.used = before;
    return false;
  }
  return true;
}

export async function fetchStylesheetText(url: string, task?: ExportTask): Promise<string | null> {
  try {
    throwIfAborted(task?.signal);
    const response = await fetch(url, { credentials: 'same-origin', signal: task?.signal });
    throwIfAborted(task?.signal);
    if (!response.ok) return null;
    const text = await response.text();
    throwIfAborted(task?.signal);
    return text;
  } catch {
    if (task?.signal?.aborted) throw abortError();
    return null;
  }
}

function recordStyleFailure(issues: ExportIssues, path: string, budget = false): void {
  recordResourceFailure(issues, 'style', path, budget ? { budget: true } : {});
}

export async function rewriteCssText(
  cssText: string,
  cssUrl: string,
  budget: ExportBudget,
  stack: Set<string>,
  issues: ExportIssues,
  task?: ExportTask,
): Promise<string> {
  throwIfAborted(task?.signal);
  let result = '';
  let lastIndex = 0;
  const importRegex = /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?([^;]*);/gi;
  const imports: Array<{ index: number; end: number; target: string; media: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(cssText)) !== null) {
    imports.push({
      index: match.index,
      end: match.index + match[0].length,
      target: match[2],
      media: match[3].trim(),
    });
  }
  for (const item of imports) {
    throwIfAborted(task?.signal);
    result += cssText.slice(lastIndex, item.index);
    const absolute = resolveHttpUrl(item.target, cssUrl);
    if (!absolute) {
      result += cssText.slice(item.index, item.end);
    } else if (stack.has(absolute)) {
      recordStyleFailure(issues, item.target);
      result += `@import url("${absolute}")${item.media ? ` ${item.media}` : ''};`;
    } else {
      const imported = await fetchStylesheetText(absolute, task);
      if (imported === null) {
        recordStyleFailure(issues, item.target);
        result += `@import url("${absolute}")${item.media ? ` ${item.media}` : ''};`;
      } else {
        stack.add(absolute);
        const before = budget.used;
        const rewritten = await rewriteCssText(imported, absolute, budget, stack, issues, task);
        stack.delete(absolute);
        if (reserveCssResult(budget, before, rewritten)) {
          result += item.media ? `@media ${item.media} {\n${rewritten}\n}` : rewritten;
        } else {
          recordStyleFailure(issues, item.target, true);
          result += `@import url("${absolute}")${item.media ? ` ${item.media}` : ''};`;
        }
      }
    }
    lastIndex = item.end;
  }
  result += cssText.slice(lastIndex);

  let output = '';
  let cursor = 0;
  const urlRegex = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;
  const urls: Array<{ index: number; end: number; target: string }> = [];
  while ((match = urlRegex.exec(result)) !== null) {
    urls.push({ index: match.index, end: match.index + match[0].length, target: match[2].trim() });
  }
  for (const item of urls) {
    throwIfAborted(task?.signal);
    output += result.slice(cursor, item.index);
    const target = item.target;
    if (/^(?:data:|#|about:|blob:)/i.test(target)) {
      output += result.slice(item.index, item.end);
    } else {
      const absolute = resolveHttpUrl(target, cssUrl);
      if (!absolute) {
        output += result.slice(item.index, item.end);
      } else {
        task?.onResource?.(target);
        const fetched = await fetchResourceResult(absolute, budget, '', task);
        if ('failure' in fetched) recordStyleFailure(issues, target, fetched.failure === 'budget');
        output += `url("${'dataUrl' in fetched ? fetched.dataUrl : absolute}")`;
      }
    }
    cursor = item.end;
  }
  output += result.slice(cursor);
  return output;
}

export async function embedStylesheets(
  doc: Document,
  base: string,
  budget: ExportBudget,
  issues: ExportIssues,
  task?: ExportTask,
): Promise<void> {
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]'));
  for (const link of links) {
    throwIfAborted(task?.signal);
    const raw = link.getAttribute('href') || '';
    const absolute = resolveHttpUrl(raw, base);
    if (!absolute) continue;
    task?.onResource?.(raw);
    const text = await fetchStylesheetText(absolute, task);
    if (text === null) {
      recordStyleFailure(issues, raw);
      link.setAttribute('href', absolute);
      continue;
    }
    const before = budget.used;
    const rewritten = await rewriteCssText(text, absolute, budget, new Set<string>([absolute]), issues, task);
    if (!reserveCssResult(budget, before, rewritten)) {
      recordStyleFailure(issues, raw, true);
      link.setAttribute('href', absolute);
      continue;
    }
    const style = doc.createElement('style');
    for (const attr of Array.from(link.attributes)) {
      const name = attr.name.toLowerCase();
      if (name === 'href' || name === 'rel' || name === 'integrity' || name === 'crossorigin') continue;
      style.setAttribute(attr.name, attr.value);
    }
    style.textContent = rewritten;
    link.replaceWith(style);
  }
}

export async function rewriteStyleAttributes(
  root: ParentNode,
  base: string,
  budget: ExportBudget,
  issues: ExportIssues,
  task?: ExportTask,
): Promise<void> {
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('[style*="url("]'))) {
    throwIfAborted(task?.signal);
    const style = element.getAttribute('style');
    if (!style) continue;
    const before = budget.used;
    const rewritten = await rewriteCssText(style, base, budget, new Set(), issues, task);
    if (reserveCssResult(budget, before, rewritten)) {
      element.setAttribute('style', rewritten);
    } else {
      recordStyleFailure(issues, `${element.tagName.toLowerCase()} style 属性`, true);
    }
  }
}
