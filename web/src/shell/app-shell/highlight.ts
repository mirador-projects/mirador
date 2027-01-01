// Lazy highlight asset loading for pages that render code blocks.

import { assetUrl, assetVersion } from "../../ui/asset-url";

let highlightPromise: Promise<void> | null = null;

export function nonceValue(): string {
  const script = document.querySelector<HTMLScriptElement>('script[nonce]');
  if (!script) return '';
  return script.getAttribute('nonce') || script.nonce || '';
}

export function ensureHighlight(): Promise<void> {
  if (window.hljs) return Promise.resolve();
  if (highlightPromise) return highlightPromise;
  highlightPromise = new Promise((resolve) => {
    // The server puts highlight.css between markdown.css and app.css; insert
    // before the last stylesheet so dynamic loads keep that cascade order
    // without matching the asset file name.
    const stylesheets = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    );
    const appCss = stylesheets[stylesheets.length - 1] ?? null;
    const version = assetVersion();
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = assetUrl('highlight.css', version);
    if (appCss?.parentNode) appCss.parentNode.insertBefore(link, appCss);
    else document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = assetUrl('highlight.js', version);
    const nonce = nonceValue();
    if (nonce) {
      script.setAttribute('nonce', nonce);
      script.nonce = nonce;
    }
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => resolve(), { once: true });
    document.head.appendChild(script);
  });
  return highlightPromise;
}
