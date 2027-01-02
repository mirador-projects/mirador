#!/usr/bin/env node
// Capture the review screenshots for the 2027-01-02 feedback prototypes.
// Serves the prototype directory over loopback and uses the repo's real Chrome
// harness (CDP Emulation.setDeviceMetricsOverride) so 390px shots are true mobile.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, withPage, sleep } from '../../../../tests/support/harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const proto = dirname(here);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2' };

async function startStaticServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const target = normalize(join(proto, rel));
      if (!target.startsWith(proto + sep) && target !== proto) { res.writeHead(403); res.end('forbidden'); return; }
      const data = await readFile(target);
      res.writeHead(200, { 'content-type': MIME[extname(target).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

const list = [
  ['folder-confirm-1440', 'folder-zip-precheck.html', 'state=confirm', 1440, 900],
  ['folder-confirm-390', 'folder-zip-precheck.html', 'state=confirm', 390, 844],
  ['folder-confirm-dark-1440', 'folder-zip-precheck.html', 'state=confirm&theme=dark', 1440, 900],
  ['folder-checking-1440', 'folder-zip-precheck.html', 'state=checking', 1440, 900],
  ['folder-compress-1440', 'folder-zip-precheck.html', 'state=compress', 1440, 900],
  ['folder-long-1440', 'folder-zip-precheck.html', 'state=long', 1440, 900],
  ['media-unsupported-1440', 'media-notice.html', 'state=unsupported', 1440, 900],
  ['media-unsupported-390', 'media-notice.html', 'state=unsupported', 390, 844],
  ['media-unsupported-dark-1440', 'media-notice.html', 'state=unsupported&theme=dark', 1440, 900],
  ['media-failed-1440', 'media-notice.html', 'state=failed', 1440, 900],
  ['media-rows-1440', 'media-notice.html', 'state=rows', 1440, 900],
  ['source-selected-1440', 'source-line-toggle.html', 'state=selected', 1440, 900],
  ['source-deselected-1440', 'source-line-toggle.html', 'state=deselected', 1440, 900],
  ['source-selected-390', 'source-line-toggle.html', 'state=selected', 390, 844],
  ['markdown-ref-1440', 'markdown-line-ref.html', '', 1440, 900],
];

const server = await startStaticServer();
const browser = await launchBrowser();
let failed = 0;
try {
  for (const [name, file, query, width, height] of list) {
    const out = join(proto, 'shots', name + '.png');
    const url = server.url + '/' + file + '?capture=1' + (query ? '&' + query : '');
    try {
      await withPage(browser, async (page) => {
        await page.goto(url);
        await page.evaluate('document.fonts.ready.then(() => true)');
        await sleep(450);
        await page.screenshot(out);
        const overflow = await page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1');
        if (overflow && width > 480) console.log('note: horizontal overflow in', name);
      }, { width, height });
      console.log('wrote', name);
    } catch (error) {
      failed += 1;
      console.error('FAILED', name, error.message);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) process.exit(1);
