// SEC-03..SEC-05, SEC-10: CSP/nonce/security headers, path safety, internal URL
// markers and multi-root routing boundaries. Real binary, real config dirs and
// headless browser.
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fetchText,
  newSettingsLink,
  openSettingsLink,
  withServer,
} from '../../support/harness.mjs';
import { IS_WINDOWS, rawRequest } from './_boundary-helpers.mjs';
import { runSec10 } from './_boundary-10.mjs';
import { SVG_SANDBOX_CSP } from './_http-helpers.mjs';

function nonceOf(csp) {
  const match = /script-src 'nonce-([0-9a-f]+)'/.exec(csp || '');
  return match ? match[1] : '';
}

function expectedCsp(nonce) {
  return `default-src 'none'; img-src 'self' https: data:; media-src 'self' https: data:; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline' https: data:; font-src 'self' https: data:; frame-src 'none'; worker-src 'self'; form-action 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'`;
}

function navNames(nodes, out = []) {
  for (const node of nodes || []) {
    out.push(node.name);
    navNames(node.children, out);
  }
  return out;
}

function navNode(nodes, name) {
  return (nodes || []).find((node) => node.name === name);
}

export const features = [
  {
    id: 'SEC-03',
    title: 'CSP、nonce 与安全响应头',
    async run(t, ctx) {
      const root = ctx.fixtureRoot;
      const pageBytes = await readFile(join(root, 'page.html'));

      await withServer({ root, noSettings: true }, async (server) => {
        const home = await fetchText(`${server.url}/`);
        const csp = home.headers.get('content-security-policy') || '';
        const nonce = nonceOf(csp);
        t.eq('page shell emits the exact strict CSP', csp, expectedCsp(nonce));
        t.eq('nonce is 16 random bytes as hex', /^[0-9a-f]{32}$/.test(nonce), true);
        t.includes('strict CSP keeps default-src none', csp, "default-src 'none'");
        t.includes('strict CSP uses only the nonce for scripts', csp, `script-src 'nonce-${nonce}';`);
        t.excludes('strict CSP never allows self scripts', csp, "script-src 'self'");
        t.excludes('strict CSP never allows inline scripts', csp, "script-src 'unsafe-inline'");
        t.excludes('strict CSP never relaxes to bare http sources', csp, ' http:');
        t.excludes('strict CSP never allows localhost sources', csp, 'localhost');
        t.includes('strict CSP keeps worker-src self', csp, "worker-src 'self'");
        t.includes('strict CSP keeps frame-src none', csp, "frame-src 'none'");
        t.includes('strict CSP keeps form-action self', csp, "form-action 'self'");
        t.includes('strict CSP keeps connect-src self', csp, "connect-src 'self'");
        t.includes('strict CSP keeps base-uri none', csp, "base-uri 'none'");
        t.includes('strict CSP keeps object-src none', csp, "object-src 'none'");
        t.excludes('main CSP has no frame-ancestors directive', csp, 'frame-ancestors');
        t.eq('page shell has nosniff', home.headers.get('x-content-type-options'), 'nosniff');
        t.eq('page shell has no-store', home.headers.get('cache-control'), 'no-store');
        t.eq('consecutive responses use different nonces', nonceOf((await fetchText(`${server.url}/`)).headers.get('content-security-policy') || '') !== nonce, true);

        const doc = await fetchText(`${server.url}/doc.md`);
        const docNonce = nonceOf(doc.headers.get('content-security-policy') || '');
        const scripts = [...doc.text.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map((match) => match[0]);
        const external = scripts.filter((tag) => /\bsrc=/.test(tag));
        const inline = scripts.filter((tag) => !/\bsrc=/.test(tag));
        t.eq('page has one same-origin app script', external.length, 1);
        t.eq('app script is the embedded asset URL', /src="\/_assets\/app\.js\?__mirador=asset/.test(external[0] || ''), true);
        t.eq('theme boot inline script carries the nonce', inline.filter((tag) => tag.includes(`nonce="${docNonce}"`)).length, 1);
        const injected = inline.filter((tag) => tag.includes('window.__injected'));
        t.eq('raw Markdown script is present in the page', injected.length, 1);
        t.eq('raw Markdown script carries no nonce', /nonce=/.test(injected[0] || ''), false);
        t.eq('page has no external script URLs', /<script[^>]+src="https?:/i.test(doc.text), false);
        t.eq('page has no external stylesheet or preload URLs', /<link[^>]+href="https?:/i.test(doc.text), false);

        // Error pages keep the same strict shell policy.
        const missing = await rawRequest(server.port, '/missing');
        t.eq('404 page still emits the strict CSP', missing.headers['content-security-policy'], expectedCsp(nonceOf(missing.headers['content-security-policy'] || '')));
        t.eq('404 page has nosniff', missing.headers['x-content-type-options'], 'nosniff');
        t.includes('error page uses the renamed icon class', missing.text, 'class="error-icon"');
        t.excludes('error page has no trust icon class', missing.text, 'trust-icon');

        // HTML/XHTML is the original top-level document on the main origin:
        // never wrapped in the mirador shell and never given the page CSP.
        const rawHtml = await rawRequest(server.port, '/page.html');
        t.eq('HTML is raw top-level on the main origin', rawHtml.status, 200);
        t.eq('HTML keeps text/html', rawHtml.headers['content-type'], 'text/html');
        t.eq('HTML has no CSP', rawHtml.headers['content-security-policy'], undefined);
        t.eq('HTML returns the original bytes', rawHtml.body.equals(pageBytes), true);
        t.eq('HTML has no attachment disposition', rawHtml.headers['content-disposition'], undefined);

        // SVG direct navigation still carries the sandbox CSP.
        const svg = await rawRequest(server.port, '/pic.svg');
        t.eq('SVG keeps the sandbox CSP', svg.headers['content-security-policy'], SVG_SANDBOX_CSP);

        // There is no safe allowlist and no second origin: previously blocked
        // types are ordinary files now, and .html/.xhtml are not source-only.
        for (const uri of ['/secret.txt', '/notes.log', '/blocked/secret.txt', '/blocked/data.bin']) {
          const res = await rawRequest(server.port, uri);
          t.eq(`text file is served normally: ${uri}`, res.status, 200);
        }
        t.eq('media file is served normally: /clip.mp4', (await rawRequest(server.port, '/clip.mp4')).status, 200);
        for (const uri of ['/report.pdf', '/report.docx']) {
          const res = await rawRequest(server.port, uri);
          t.eq(`binary file is served normally: ${uri}`, res.status, 200);
          t.eq(`binary file has no page CSP: ${uri}`, res.headers['content-security-policy'], undefined);
        }
        const zip = await rawRequest(server.port, '/sample.zip');
        t.eq('archive container is served through archive routing', zip.status, 301);
        t.eq('archive redirect targets the archive directory', zip.headers.location, '/sample.zip/');
        t.eq('directory zip is available', (await rawRequest(server.port, '/?download=zip')).status, 200);
        t.eq('directory zip of a subdirectory is available', (await rawRequest(server.port, '/blocked/?download=zip')).status, 200);
        const offline = await rawRequest(server.port, '/doc.md?__mirador=offline&prepare=1');
        t.eq('offline export is available', offline.status, 200);
        t.eq('offline export on a plain root returns a token', /^[0-9a-f]{32}$/.test(JSON.parse(offline.text).token || ''), true);
        const exported = await rawRequest(server.port, '/doc.md?__mirador=export');
        t.eq('export entry renders Markdown', exported.status, 200);
        t.includes('export entry returns the rendered document', exported.text, 'class="markdown-body"');
        const format = await rawRequest(server.port, '/_format?__mirador=format', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: '*/*' },
          body: JSON.stringify({ provider: 'prettier-babel', filename: 'a.js', content: 'x' }),
        });
        t.eq('browser-side formatter is rejected as before', format.status, 400);
        t.includes('browser-side formatter copy is unchanged', format.text, '该格式化器在浏览器端运行');

        await ctx.withPage(async (page) => {
          await page.goto(`${server.url}/doc.md`);
          t.eq('browser loads the document page', await page.waitFor(`document.querySelector('.markdown-body')`, 5000), true);
          t.eq('browser boot script runs under the nonce CSP', await page.evaluate(`document.documentElement.classList.contains('js')`), true);
          t.eq('raw injected script did not execute', await page.evaluate(`window.__injected === undefined`), true);
          t.includes('raw injected script tag is still in the DOM', await page.html(), 'window.__injected');
          t.eq('browser loaded no external scripts', await page.evaluate(`Array.from(document.scripts).filter(s => s.getAttribute('src')).every(s => s.getAttribute('src').startsWith('/'))`), true);
          const inlineNonces = await page.evaluate(`Array.from(document.scripts).filter(s => !s.getAttribute('src')).map(s => s.nonce)`);
          t.eq('browser boot inline script carries a nonce', inlineNonces.filter((value) => /^[0-9a-f]{32}$/.test(value)).length, 1);
          t.eq('browser injected inline script has no nonce', inlineNonces.filter((value) => !value).length, 1);

          // HTML executes on the main origin: same-origin scripts run.
          await page.goto(`${server.url}/page.html`);
          t.eq('browser runs the raw HTML document', await page.evaluate(`document.querySelector('h1')?.textContent`), 'Main HTML');
          t.eq('browser executes the HTML script on the main origin', await page.evaluate(`window.__htmlScript`), 'main_origin_script_runs');
        });
      });
    },
  },

  {
    id: 'SEC-04',
    title: '路径归一化、符号链接与特殊文件',
    browser: false,
    async run(t, ctx) {
      const root = ctx.fixtureRoot;
      const outside = join(ctx.fixtureTempDir, 'outside');
      const sibling = join(ctx.fixtureTempDir, 'root-sibling');
      await mkdir(outside, { recursive: true });
      await mkdir(sibling, { recursive: true });
      await writeFile(join(outside, 'secret.txt'), 'outside_secret_marker\n');
      await writeFile(join(sibling, 'secret.txt'), 'sibling_secret_marker\n');
      let socketServer = null;
      let locked = null;
      try {
        if (!IS_WINDOWS) {
          await symlink(join(root, 'doc.md'), join(root, 'alias.md'));
          await symlink(join(root, 'sub'), join(root, 'aliasdir'));
          await symlink(join(outside, 'secret.txt'), join(root, 'escape.md'));
          await symlink(outside, join(root, 'escape-dir'));
          await symlink(join(sibling, 'secret.txt'), join(root, 'escape-prefix'));
          await symlink(join(root, 'missing-target'), join(root, 'broken.md'));
          await symlink(join(root, 'loop-b'), join(root, 'loop-a'));
          await symlink(join(root, 'loop-a'), join(root, 'loop-b'));
          await symlink('/dev/null', join(root, 'devnull'));
          const fifo = spawnSync('mkfifo', [join(root, 'pipe.fifo')], { encoding: 'utf8' });
          if (fifo.status !== 0) throw new Error(`mkfifo failed: ${fifo.stderr}`);
          socketServer = net.createServer();
          await new Promise((resolve, reject) => {
            socketServer.once('error', reject);
            socketServer.listen(join(root, 'sock'), resolve);
          });
          locked = join(root, 'locked');
          await mkdir(locked);
          await writeFile(join(locked, 'hidden.md'), '# hidden\n');
          await chmod(locked, 0o000);
        }

        await withServer({ root, noSettings: true }, async (server) => {
          for (const [path, marker] of [
            ['/sub/../doc.md', 'path_doc_marker'],
            ['/sub/./child.md', 'path_child_marker'],
            ['/deep/one/../one/two/leaf.md', 'deep_leaf_marker'],
            ['/./doc.md', 'path_doc_marker'],
          ]) {
            const res = await rawRequest(server.port, path);
            t.eq(`normalizes ${path}`, res.status, 200);
            t.includes(`normalized ${path} serves the file`, res.text, marker);
          }
          for (const path of ['/%2e%2e/doc.md', '/..%2F..%2Fetc%2Fpasswd', '/%2e%2e%2F%2e%2e%2Fetc%2Fpasswd', '/sub/../../etc/passwd']) {
            const res = await rawRequest(server.port, path);
            t.eq(`rejects escape ${path}`, res.status, 403);
            t.excludes(`escape ${path} leaks no bytes`, res.text, 'root:x:');
          }
          const escaped = await rawRequest(server.port, '/escape.md');
          t.eq('out-of-root symlink is forbidden', escaped.status, 403);
          t.excludes('out-of-root symlink leaks no bytes', escaped.text, 'outside_secret_marker');
          t.eq('out-of-root symlink directory is forbidden', (await rawRequest(server.port, '/escape-dir/secret.txt')).status, 403);
          const prefix = await rawRequest(server.port, '/escape-prefix');
          t.eq('root-prefix sibling symlink is forbidden', prefix.status, 403);
          t.excludes('root-prefix sibling symlink leaks no bytes', prefix.text, 'sibling_secret_marker');
          if (!IS_WINDOWS) {
            const devnull = await rawRequest(server.port, '/devnull');
            t.eq('device symlink is forbidden', devnull.status, 403);
            t.includes('device symlink renders the 403 error page', devnull.text, '<h1>无法访问</h1>');
            t.excludes('device symlink does not leak the resolved target path', devnull.text, '/dev/null');
          }

          for (const [path, marker] of [
            ['/a%20b.md', 'space_file_marker'],
            ['/%E4%B8%AD%E6%96%87.md', 'unicode_file_marker'],
            ['/sub%2Fchild.md', 'path_child_marker'],
            ['/dir%20with%20space/note.md', 'space_dir_marker'],
          ]) {
            const res = await rawRequest(server.port, path);
            t.eq(`decodes ${path} once`, res.status, 200);
            t.includes(`decoded ${path} serves the file`, res.text, marker);
          }
          for (const path of ['/sub%5Cchild.md', '/doc.md%00.png', '/%FF', '/%C3%28']) {
            const res = await rawRequest(server.port, path);
            t.eq(`rejects malformed URL ${path}`, res.status, 400);
            t.includes(`malformed URL ${path} explains the error`, res.text, '地址格式不正确');
          }
          for (const path of ['/%252e%252e/etc/passwd', '/sub%252Fchild.md', '/missing.md', '/doc.md/child.md', '/sub/child.md/x', '/doc.md/', '/doc.md%2F', '/index.html/']) {
            const res = await rawRequest(server.port, path);
            t.eq(`missing or trailing slash ${path} is 404`, res.status, 404);
            t.includes(`missing ${path} explains the error`, res.text, '这个文件不存在，或已被移动');
          }

          const subNoSlash = await rawRequest(server.port, '/sub');
          t.eq('directory without slash is 301', subNoSlash.status, 301);
          t.eq('directory redirect adds the trailing slash', subNoSlash.headers.location, '/sub/');
          const subQuery = await rawRequest(server.port, '/sub?x=1&y=2');
          t.eq('directory redirect keeps the query string', subQuery.headers.location, '/sub/?x=1&y=2');
          const spaceDir = await rawRequest(server.port, '/dir%20with%20space?q=1');
          t.eq('directory redirect re-encodes the path and keeps query', spaceDir.headers.location, '/dir%20with%20space/?q=1');

          const home = await rawRequest(server.port, '/');
          t.eq('root stays a directory listing', home.status, 200);
          t.includes('root listing marks the directory page', home.text, 'data-page="dir"');
          t.includes('root listing still shows index.html', home.text, 'data-file="index.html"');
          t.excludes('root listing does not auto-serve index.html', home.text, '<h1>Index page</h1>');
          const index = await rawRequest(server.port, '/index.html');
          t.eq('index.html is served when requested directly', index.status, 200);
          t.includes('index.html returns its raw content', index.text, 'index_html_marker');

          if (!IS_WINDOWS) {
            const alias = await rawRequest(server.port, '/alias.md');
            t.eq('in-root symlink file is allowed', alias.status, 200);
            t.includes('in-root symlink renders the target', alias.text, 'path_doc_marker');
            const aliasDir = await rawRequest(server.port, '/aliasdir/child.md');
            t.eq('in-root symlink directory is allowed', aliasDir.status, 200);
            t.includes('in-root symlink directory serves the target', aliasDir.text, 'path_child_marker');
            const aliasDirRedirect = await rawRequest(server.port, '/aliasdir');
            t.eq('symlink directory without slash redirects', aliasDirRedirect.status, 301);
            t.eq('symlink directory redirect keeps its URL spelling', aliasDirRedirect.headers.location, '/aliasdir/');
            const aliasDirListing = await rawRequest(server.port, '/aliasdir/');
            t.eq('symlink directory listing works', aliasDirListing.status, 200);
            t.includes('symlink directory listing shows target children', aliasDirListing.text, 'data-file="child.md"');
            t.eq('broken symlink is 404', (await rawRequest(server.port, '/broken.md')).status, 404);
            t.eq('symlink loop is 404', (await rawRequest(server.port, '/loop-a')).status, 404);

            const started = Date.now();
            const fifo = await rawRequest(server.port, '/pipe.fifo', { timeoutMs: 2000 });
            const elapsed = Date.now() - started;
            t.eq('FIFO request is 404', fifo.status, 404);
            t.eq('FIFO request does not hang', elapsed < 1500, true, `${elapsed}ms`);
            t.includes('FIFO request explains the preview refusal', fifo.text, '这个文件无法预览');
            const socket = await rawRequest(server.port, '/sock');
            t.eq('socket request is 404', socket.status, 404);
            t.includes('socket request explains the preview refusal', socket.text, '这个文件无法预览');

            const listing = await rawRequest(server.port, '/');
            for (const name of ['alias.md', 'aliasdir', 'pipe.fifo', 'sock']) {
              t.includes(`directory listing shows ${name} as a file row`, listing.text, `data-file="${name}"`);
              t.excludes(`directory listing does not show ${name} as a directory row`, listing.text, `data-name="${name}"`);
            }
            const nav = JSON.parse((await rawRequest(server.port, '/_nav?__mirador=nav')).text);
            const names = navNames(nav.tree);
            t.eq('nav includes real files', names.includes('doc.md'), true);
            for (const [name, fileKind] of [['alias.md', 'doc'], ['aliasdir', 'binary'], ['pipe.fifo', 'binary'], ['sock', 'binary']]) {
              const node = navNode(nav.tree, name);
              t.eq(`nav lists ${name} as a file node without expansion`, {
                type: node?.type,
                href: node?.href,
                fileKind: node?.file_kind,
                hasLoadingScene: Object.prototype.hasOwnProperty.call(node || {}, 'loading_scene'),
                hasChildren: Object.prototype.hasOwnProperty.call(node || {}, 'children'),
              }, { type: 'file', href: `/${name}`, fileKind, hasLoadingScene: false, hasChildren: false });
            }
            if (typeof process.getuid === 'function' && process.getuid() !== 0) {
              const lockedPage = await rawRequest(server.port, '/locked/');
              t.eq('unreadable directory is 403', lockedPage.status, 403);
              t.includes('unreadable directory explains the failure', lockedPage.text, '目录加载失败，请稍后重试');
            } else {
              t('unreadable directory check skipped when running as root', true);
            }
          }
        });
      } finally {
        if (locked) await chmod(locked, 0o755).catch(() => {});
        if (socketServer) await new Promise((resolve) => socketServer.close(resolve));
      }
    },
  },

  {
    id: 'SEC-05',
    title: '内部 URL 标记与真实文件优先',
    browser: false,
    async run(t, ctx) {
      const root = ctx.fixtureRoot;
      const extraDirs = [];
      try {
        // Clean root: marker routes succeed, unmarked paths are ordinary files or 404.
        await withServer({ root, unitName: 'sec05-clean' }, async (server) => {
          for (const path of ['/search', '/search?__mirador=search', '/search?__mirador=search&q=internal_route_doc_marker', '/search?__mirador=wrong', '/search?__mirador=']) {
            const res = await fetchText(`${server.url}${path}`);
            t.eq(`removed search route ${path} is 404`, res.status, 404);
            t.excludes(`removed search route ${path} renders no search page`, res.text, 'search-page-form');
          }
          const nav = await fetchText(`${server.url}/_nav?__mirador=nav`);
          t.eq('marked nav returns JSON', nav.status, 200);
          t.eq('marked nav content type is JSON', nav.headers.get('content-type') || '', 'application/json');
          t.includes('marked nav payload has a tree', nav.text, '"tree"');
          for (const path of ['/_nav', '/_nav?__mirador=wrong']) {
            t.eq(`unmarked ${path} is 404`, (await fetchText(`${server.url}${path}`)).status, 404);
          }
          for (const path of ['/_nav', '/_nav?__mirador=nav']) {
            const res = await rawRequest(server.port, path, { method: 'POST', headers: { accept: '*/*' } });
            t.eq(`POST ${path} is 405 before marker routing`, res.status, 405);
            t.excludes(`POST ${path} is not the nav payload`, res.text, '"tree"');
          }
          for (const path of ['/search', '/search?__mirador=search']) {
            const res = await rawRequest(server.port, path, { method: 'POST', headers: { accept: '*/*' } });
            t.eq(`POST ${path} is an ordinary file-path 405`, res.status, 405);
            t.includes(`POST ${path} returns the error page`, res.text, 'data-error-page="1"');
            t.excludes(`POST ${path} leaks no nav payload`, res.text, '"tree"');
          }
          const css = await rawRequest(server.port, '/_assets/app.css?__mirador=asset');
          t.eq('marked asset serves the embedded stylesheet', css.status, 200);
          t.includes('marked asset content type is CSS', css.headers['content-type'] || '', 'text/css');
          t.eq('marked asset keeps immutable caching', css.headers['cache-control'], 'public, max-age=31536000, immutable');
          const versioned = await rawRequest(server.port, '/_assets/app.css?__mirador=asset&v=deadbeef');
          t.eq('v= only keys the cache and keeps the same bytes', versioned.body.equals(css.body), true);
          t.eq('marked asset app.js serves JavaScript', (await rawRequest(server.port, '/_assets/app.js?__mirador=asset')).headers['content-type'], 'text/javascript; charset=utf-8');
          for (const path of ['/_assets/unknown.js?__mirador=asset', '/_assets/app.css', '/_assets/app.css?__mirador=wrong']) {
            t.eq(`non-whitelisted or unmarked asset ${path} is 404`, (await rawRequest(server.port, path)).status, 404);
          }

          const formatGet = await rawRequest(server.port, '/_format?__mirador=format');
          t.eq('marked /_format rejects GET', formatGet.status, 405);
          t.includes('marked /_format GET copy', formatGet.text, '这个操作暂时不支持');
          const formatBad = await rawRequest(server.port, '/_format?__mirador=format', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: '*/*' },
            body: '{bad',
          });
          t.eq('marked /_format rejects malformed JSON', formatBad.status, 400);
          t.includes('marked /_format malformed JSON copy', formatBad.text, '请求格式不正确');
          const formatMissing = await rawRequest(server.port, '/_format?__mirador=format', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: '*/*' },
            body: JSON.stringify({ provider: 'missing', filename: '', content: 'x' }),
          });
          t.eq('marked /_format rejects an unknown provider', formatMissing.status, 400);
          t.includes('marked /_format unknown provider copy', formatMissing.text, '找不到对应的格式化器');
          t.eq('unmarked /_format is 404', (await rawRequest(server.port, '/_format')).status, 404);
          const unmarkedFormatPost = await rawRequest(server.port, '/_format', { method: 'POST', headers: { accept: '*/*' } });
          t.eq('unmarked POST /_format is a normal file-path 405', unmarkedFormatPost.status, 405);
          t.includes('unmarked POST /_format uses the error page', unmarkedFormatPost.text, 'data-error-page="1"');

          const archiveGet = await rawRequest(server.port, '/_archive?__mirador=archive');
          t.eq('marked /_archive rejects GET', archiveGet.status, 405);
          t.includes('marked /_archive GET copy', archiveGet.text, '这个操作暂时不支持');
          const archivePost = await rawRequest(server.port, '/_archive?__mirador=archive', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', accept: '*/*' },
            body: '',
          });
          t.eq('marked /_archive rejects an empty unlock form', archivePost.status, 400);
          t.eq('unmarked /_archive is 404', (await rawRequest(server.port, '/_archive')).status, 404);
          const unmarkedArchivePost = await rawRequest(server.port, '/_archive', { method: 'POST', headers: { accept: '*/*' } });
          t.eq('unmarked POST /_archive is a normal file-path 405', unmarkedArchivePost.status, 405);
          t.includes('unmarked POST /_archive uses the error page', unmarkedArchivePost.text, 'data-error-page="1"');

          for (const path of ['/settings', '/settings?__mirador=settings', '/settings?__mirador=wrong']) {
            t.eq(`main origin ${path} is 404`, (await rawRequest(server.port, path)).status, 404);
          }
          for (const path of ['/doc.md?__mirador=search', '/doc.md?__mirador=asset', '/doc.md?__mirador=unknown']) {
            const res = await rawRequest(server.port, path);
            t.eq(`marker on ordinary path ${path} is ignored`, res.status, 200);
            t.includes(`marker on ${path} renders the document`, res.text, 'internal_route_doc_marker');
          }
          const subDir = await rawRequest(server.port, '/sub/?__mirador=nav');
          t.includes('marker on directory path is ignored', subDir.text, 'data-page="dir"');
          t.includes('marker on directory path lists children', subDir.text, 'data-file="child.md"');

          const exportDoc = await rawRequest(server.port, '/doc.md?__mirador=export');
          t.eq('export marker renders Markdown', exportDoc.status, 200);
          t.includes('export marker returns the rendered document', exportDoc.text, 'class="markdown-body"');
          t.eq('export marker on non-Markdown is 404', (await rawRequest(server.port, '/page.html?__mirador=export')).status, 404);
          const offlineNoPrepare = await rawRequest(server.port, '/doc.md?__mirador=offline');
          t.eq('offline marker without prepare is 400', offlineNoPrepare.status, 400);
          t.includes('offline without prepare returns JSON error', offlineNoPrepare.text, '缺少 prepare 参数');
          const offlinePrepared = JSON.parse((await rawRequest(server.port, '/doc.md?__mirador=offline&prepare=1')).text);
          const zip = await rawRequest(server.port, `/doc.md?__mirador=offline&token=${offlinePrepared.token}`);
          t.eq('offline zip token downloads the archive', zip.status, 200);
          t.includes('offline zip content type', zip.headers['content-type'] || '', 'application/zip');
          t.eq('offline zip starts with PK', zip.body.subarray(0, 2).toString() === 'PK', true);
          t.eq('offline marker on non-Markdown is 404', (await rawRequest(server.port, '/page.html?__mirador=offline')).status, 404);
          for (const path of ['/page.html?raw=1&__mirador=export', '/page.html?raw=1&__mirador=offline', '/page.html?__mirador=offline&prepare=1']) {
            t.eq(`HTML source ${path} is 404`, (await rawRequest(server.port, path)).status, 404);
          }
          const subresourceMarker = await rawRequest(server.port, '/page.html?__mirador=export', { headers: { 'sec-fetch-dest': 'script', accept: '*/*' } });
          t.eq('HTML subresource export marker is 404', subresourceMarker.status, 404);

          // Settings origin: marker required, session required, no file surface.
          const link = newSettingsLink(server);
          const opened = await openSettingsLink(link);
          const settingsOrigin = new URL(link).origin;
          const cleanUrl = `${settingsOrigin}/settings?__mirador=settings`;
          const settingsPage = await fetchText(cleanUrl, { headers: { cookie: opened.cookie } });
          t.eq('settings origin renders the settings page with a session', settingsPage.status, 200);
          t.includes('settings page mounts the settings form', settingsPage.text, 'settings-form');
          t.includes('settings page mounts the settings island', settingsPage.text, 'data-islands="settings"');
          const settingsPort = Number(new URL(settingsOrigin).port);
          const noCookie = await rawRequest(settingsPort, '/settings?__mirador=settings');
          t.eq('settings marker without a session is 404', noCookie.status, 404);
          t.includes('settings without a session reports the expired link', noCookie.text, '设置链接已失效');
          t.excludes('settings without a session shows no form', noCookie.text, 'settings-form');
          const noMarker = await rawRequest(settingsPort, '/settings', { headers: { cookie: opened.cookie } });
          t.eq('settings origin without marker is 404', noMarker.status, 404);
          t.includes('settings origin without marker uses the plain 404', noMarker.text, '页面不存在');
          t.eq('settings origin with wrong marker is 404', (await rawRequest(settingsPort, '/settings?__mirador=wrong', { headers: { cookie: opened.cookie } })).status, 404);
          t.eq('settings asset with marker is 200', (await rawRequest(settingsPort, '/_assets/app.css?__mirador=asset')).status, 200);
          t.eq('settings asset without marker is 404', (await rawRequest(settingsPort, '/_assets/app.css')).status, 404);
        });

        // Precedence root: real files and the real _assets directory win without the marker.
        const realBase = await mkdtemp(join(tmpdir(), 'mirador-sec05-real-'));
        extraDirs.push(realBase);
        const realRoot = join(realBase, 'root');
        await mkdir(join(realRoot, '_assets'), { recursive: true });
        await writeFile(join(realRoot, 'doc.md'), '# Real\n\nreal_doc_marker\n');
        await writeFile(join(realRoot, 'search'), 'real_search_file_marker\n');
        await writeFile(join(realRoot, '_nav'), 'real_nav_file_marker\n');
        await writeFile(join(realRoot, '_format'), 'real_format_file_marker\n');
        await writeFile(join(realRoot, '_archive'), 'real_archive_file_marker\n');
        await writeFile(join(realRoot, 'settings'), 'real_settings_file_marker\n');
        await writeFile(join(realRoot, '_assets/app.css'), 'real_app_css_marker\n');
        await writeFile(join(realRoot, '_assets/highlight.css'), 'real_highlight_css_marker\n');
        await writeFile(join(realRoot, '_assets/unknown.js'), 'real_unknown_js_marker\n');
        await withServer({ root: realRoot, noSettings: true }, async (server) => {
          const realSearch = await rawRequest(server.port, '/search');
          t.eq('real search file wins without the marker', realSearch.status, 200);
          t.includes('real search file content is served', realSearch.text, 'real_search_file_marker');
          t.excludes('real search file is not the search page', realSearch.text, 'search-page-form');
          const markedSearch = await rawRequest(server.port, '/search?__mirador=search');
          t.eq('removed search marker is ignored over the real search file', markedSearch.status, 200);
          t.includes('real search file still wins with the old search marker', markedSearch.text, 'real_search_file_marker');
          t.excludes('old search marker never renders a search page', markedSearch.text, 'search-page-form');
          for (const path of ['/search?__mirador=search&q=hello', '/search?__mirador=wrong']) {
            const res = await rawRequest(server.port, path);
            t.eq(`wrong marker at ${path} serves the real search file`, res.status, 200);
            t.includes(`real search file content at ${path}`, res.text, 'real_search_file_marker');
          }

          const realNav = await rawRequest(server.port, '/_nav');
          t.eq('real _nav file wins without the marker', realNav.status, 200);
          t.includes('real _nav content is served', realNav.text, 'real_nav_file_marker');
          const markedNav = await rawRequest(server.port, '/_nav?__mirador=nav');
          t.includes('marked nav returns JSON over the real _nav file', markedNav.headers['content-type'] || '', 'application/json');
          t.excludes('marked nav does not serve the real _nav file', markedNav.text, 'real_nav_file_marker');
          t.includes('wrong marker falls back to the real _nav file', (await rawRequest(server.port, '/_nav?__mirador=wrong')).text, 'real_nav_file_marker');

          const markedCss = await rawRequest(server.port, '/_assets/app.css?__mirador=asset');
          t.eq('marked asset wins over the real _assets file', markedCss.status, 200);
          t.includes('marked asset returns embedded CSS', markedCss.headers['content-type'] || '', 'text/css');
          t.excludes('marked asset does not serve the real file', markedCss.text, 'real_app_css_marker');
          t.includes('embedded CSS is real app CSS', markedCss.text.includes('@font-face') || markedCss.text.includes('--'), true);
          const realCss = await rawRequest(server.port, '/_assets/app.css');
          t.eq('real _assets file wins without the marker', realCss.status, 200);
          t.includes('real _assets file is served as a page', realCss.headers['content-type'] || '', 'text/html');
          t.includes('real _assets file content is served', realCss.text, 'real_app_css_marker');
          t.includes('wrong marker falls back to the real _assets file', (await rawRequest(server.port, '/_assets/app.css?__mirador=wrong')).text, 'real_app_css_marker');
          const markedHighlight = await rawRequest(server.port, '/_assets/highlight.css?__mirador=asset');
          t.excludes('marked highlight asset does not serve the real file', markedHighlight.text, 'real_highlight_css_marker');
          t.includes('real highlight file wins without the marker', (await rawRequest(server.port, '/_assets/highlight.css')).text, 'real_highlight_css_marker');
          const unlisted = await rawRequest(server.port, '/_assets/unknown.js?__mirador=asset');
          t.eq('unlisted asset name falls back to the real file', unlisted.status, 200);
          t.includes('unlisted asset serves the real file content', unlisted.text, 'real_unknown_js_marker');

          const realAssetsDir = await rawRequest(server.port, '/_assets/');
          t.eq('real _assets directory is listed without the marker', realAssetsDir.status, 200);
          t.includes('real _assets directory page marker', realAssetsDir.text, 'data-page="dir"');
          t.includes('real _assets directory lists app.css', realAssetsDir.text, 'data-file="app.css"');
          const assetsRedirect = await rawRequest(server.port, '/_assets?__mirador=asset');
          t.eq('real _assets directory without slash redirects', assetsRedirect.status, 301);
          t.eq('_assets redirect keeps the marker in the query', assetsRedirect.headers.location, '/_assets/?__mirador=asset');
          const assetsRedirected = await rawRequest(server.port, '/_assets/?__mirador=asset');
          t.includes('marker is ignored on the real _assets directory', assetsRedirected.text, 'data-page="dir"');

          const formatMarked = await rawRequest(server.port, '/_format?__mirador=format');
          t.eq('marked /_format wins over the real file', formatMarked.status, 405);
          t.includes('marked /_format is the internal text response', formatMarked.headers['content-type'] || '', 'text/plain');
          t.excludes('marked /_format does not serve the real file', formatMarked.text, 'real_format_file_marker');
          for (const path of ['/_format', '/_format?__mirador=wrong']) {
            const res = await rawRequest(server.port, path);
            t.eq(`real _format file wins at ${path}`, res.status, 200);
            t.includes(`real _format content at ${path}`, res.text, 'real_format_file_marker');
          }
          const unmarkedFormatPost = await rawRequest(server.port, '/_format', { method: 'POST', headers: { accept: '*/*' } });
          t.eq('unmarked POST /_format is 405 even with a real file', unmarkedFormatPost.status, 405);
          t.includes('unmarked POST /_format returns the error page', unmarkedFormatPost.text, 'data-error-page="1"');
          t.excludes('unmarked POST /_format does not serve the real file', unmarkedFormatPost.text, 'real_format_file_marker');

          const archiveMarked = await rawRequest(server.port, '/_archive?__mirador=archive');
          t.eq('marked /_archive wins over the real file', archiveMarked.status, 405);
          t.excludes('marked /_archive does not serve the real file', archiveMarked.text, 'real_archive_file_marker');
          for (const path of ['/_archive', '/_archive?__mirador=wrong']) {
            const res = await rawRequest(server.port, path);
            t.eq(`real _archive file wins at ${path}`, res.status, 200);
            t.includes(`real _archive content at ${path}`, res.text, 'real_archive_file_marker');
          }
          const unmarkedArchivePost = await rawRequest(server.port, '/_archive', { method: 'POST', headers: { accept: '*/*' } });
          t.eq('unmarked POST /_archive is 405 even with a real file', unmarkedArchivePost.status, 405);
          t.excludes('unmarked POST /_archive does not serve the real file', unmarkedArchivePost.text, 'real_archive_file_marker');

          for (const path of ['/settings?__mirador=settings', '/settings']) {
            const res = await rawRequest(server.port, path);
            t.eq(`main origin ${path} serves the real settings file`, res.status, 200);
            t.includes(`main origin ${path} real content`, res.text, 'real_settings_file_marker');
            t.excludes(`main origin ${path} is not the settings page`, res.text, 'settings-form');
          }
          t.includes('marker on ordinary path is ignored over a real file', (await rawRequest(server.port, '/doc.md?__mirador=search')).text, 'real_doc_marker');
        });
      } finally {
        for (const dir of extraDirs) await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
  },

  {
    id: 'SEC-10',
    title: '多根前缀路由、根名解析与跨根隔离',
    browser: false,
    async run(t, ctx) {
      await runSec10(t, ctx);
    },
  },
];
