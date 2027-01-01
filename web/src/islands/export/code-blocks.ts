/** Code block chrome (language bar + copy button) injected into exported documents. */
import { HIGHLIGHT_SKIP_CHARS } from '../../contracts/export-rules';
import { DATA_ATTRS, DOM_SELECTORS } from '../../contracts/dom';

export const CODE_LANG_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 9-3 3 3 3"/><path d="m16 9 3 3-3 3"/></svg>';
export const COPY_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

export function codeLanguage(code: HTMLElement): string {
  const match = (code.className || '').match(/(?:^|\s)language-([\w-]+)/);
  return match ? match[1] : '代码';
}

/// 导出页没有 mirador 的 code island，给每个代码块补上语言条与复制按钮结构。
export function prepareCodeBlocks(root: HTMLElement): void {
  const codes = Array.from(root.querySelectorAll<HTMLElement>('pre > code'));
  for (const code of codes) {
    const pre = code.parentElement;
    if (!pre) continue;
    let block = pre.closest<HTMLElement>(DOM_SELECTORS.codeBlockContainer);
    if (!block) {
      block = document.createElement('div');
      block.className = 'code-block';
      pre.parentNode?.insertBefore(block, pre);
      block.appendChild(pre);
    }
    let bar = Array.from(block.children).find(
      (child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains('code-bar'),
    ) || null;
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'code-bar';
      block.insertBefore(bar, pre);
    }
    const skipped = code.getAttribute(DATA_ATTRS.highlightSkipped) === '1'
      || Boolean(code.textContent && code.textContent.length > HIGHLIGHT_SKIP_CHARS);
    const lang = document.createElement('span');
    lang.className = 'lang';
    lang.innerHTML = CODE_LANG_ICON;
    lang.appendChild(document.createTextNode(`${codeLanguage(code)}${skipped ? ' · 高亮已关闭' : ''}`));
    const button = document.createElement('button');
    button.className = 'copy-btn';
    button.type = 'button';
    button.setAttribute('aria-label', '复制代码');
    button.setAttribute('aria-live', 'polite');
    button.innerHTML = `${COPY_ICON}<span class="copy-label">复制</span>`;
    bar.textContent = '';
    bar.append(lang, button);
  }
}
