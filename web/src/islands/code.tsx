import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { copyWithFeedback } from '../copy-feedback';
import { Icon } from '../icons';
import { hasExplicitLanguage, languageOf, whenHljsReady } from '../utils';
import type { IslandCleanup } from '../types';
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from '../contracts/dom';
import { HIGHLIGHT_SKIP_CHARS } from '../ui/limits';
import {
  FILE_TOOLS_ISLAND,
  HIGHLIGHTED_EVENT,
  pageHasIsland,
} from '../contracts/island-events';

function CodeBar({ code, lang, skipped }: { code: HTMLElement; lang: string; skipped: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  // The copy button cooperates with the file-tools island; read the page
  // manifest through the shared capability helper instead of inline parsing.
  const fileTools = pageHasIsland(FILE_TOOLS_ISLAND);

  return (
    <>
      <span class="lang">
        <Icon name="code" />
        {lang}
        {skipped ? ' · 高亮已关闭' : ''}
      </span>
      {fileTools ? <button
        ref={button}
        class="copy-btn"
        type="button"
        aria-label="复制代码"
        onClick={() => {
          if (button.current) void copyWithFeedback(button.current, code.innerText);
        }}
      >
        <Icon name="copy" />
        <span class="copy-label">复制</span>
      </button> : null}
    </>
  );
}

export function mountMarkdownCode(): IslandCleanup {
  const article = queryDom(document, DOM_SELECTORS.markdownBody);
  if (!article) return () => {};
  let disposed = false;
  const pending = new Set<{
    wrapper: HTMLElement;
    observer: IntersectionObserver | null;
    highlight: () => void;
  }>();
  const built: Array<{
    wrapper: HTMLElement;
    pre: HTMLElement;
    bar: HTMLElement;
    skipped: boolean;
    code: HTMLElement;
  }> = [];

  function currentRoot(): HTMLElement | null {
    const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
    return card && getComputedStyle(card).overflowY === 'auto' ? card : null;
  }

  function observe(record: { wrapper: HTMLElement; observer: IntersectionObserver | null; highlight: () => void }): void {
    record.observer?.disconnect();
    const observer = new IntersectionObserver((entries) => {
      if (disposed || !entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      pending.delete(record);
      whenHljsReady(record.highlight);
    }, { root: currentRoot(), rootMargin: '1200px 0px' });
    record.observer = observer;
    observer.observe(record.wrapper);
  }

  const breakpoint = window.matchMedia('(max-width: 900px)');
  const onBreakpoint = (): void => {
    if (disposed) return;
    for (const record of pending) observe(record);
  };
  breakpoint.addEventListener('change', onBreakpoint);

  const blocks = Array.from(article.querySelectorAll<HTMLElement>('pre > code'));
  for (const code of blocks) {
    const pre = code.parentElement;
    if (!pre || pre.closest(DOM_SELECTORS.codeBlockContainer)) continue;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    const bar = document.createElement('div');
    bar.className = 'code-bar';
    pre.parentNode?.insertBefore(wrapper, pre);
    wrapper.appendChild(bar);
    wrapper.appendChild(pre);

    const lang = languageOf(code);
    const skipped = Boolean(code.textContent && code.textContent.length > HIGHLIGHT_SKIP_CHARS);
    built.push({ wrapper, pre, bar, skipped, code });
    if (skipped) code.setAttribute(DATA_ATTRS.highlightSkipped, '1');
    render(<CodeBar code={code} lang={lang} skipped={skipped} />, bar);

    if (skipped || !hasExplicitLanguage(code)) continue;
    const highlight = () => {
      if (disposed || !code.isConnected || !window.hljs) return;
      try {
        window.hljs.highlightElement(code);
      } catch {
        // keep plain text
      }
      code.dispatchEvent(new CustomEvent(HIGHLIGHTED_EVENT, { bubbles: true }));
    };
    if ('IntersectionObserver' in window) {
      const record = { wrapper, observer: null as IntersectionObserver | null, highlight };
      pending.add(record);
      observe(record);
    } else {
      whenHljsReady(highlight);
    }
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    disposed = true;
    breakpoint.removeEventListener('change', onBreakpoint);
    for (const record of pending) record.observer?.disconnect();
    pending.clear();
    for (const item of built) {
      render(null, item.bar);
      if (item.skipped) item.code.removeAttribute(DATA_ATTRS.highlightSkipped);
      if (item.wrapper.parentNode) {
        item.wrapper.parentNode.insertBefore(item.pre, item.wrapper);
        item.wrapper.remove();
      }
    }
    built.length = 0;
  };
}
