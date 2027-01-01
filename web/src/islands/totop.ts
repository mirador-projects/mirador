import { DATA_ATTRS, DOM_SELECTORS, queryDom } from '../contracts/dom';

export function mountBackToTop(): void {
  if (!document.body.hasAttribute(DATA_ATTRS.toTop)) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'totop';
  button.title = '回到顶部';
  button.setAttribute('aria-label', '回到顶部');
  button.textContent = '↑';
  button.addEventListener('click', () => {
    const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
    if (card && getComputedStyle(card).overflowY === 'auto') {
      card.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  });
  document.body.appendChild(button);
}
