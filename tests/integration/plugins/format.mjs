import { readFile, readdir, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import {
  fetchText,
  freePort,
  newGlobalSettingsLink,
  newSettingsLink,
  openSettingsLink,
  readRuntimeRecords,
  withServer,
} from '../../support/harness.mjs';
import {
  clickFormat,
  formatFetchLog,
  formattedText,
  installFetchLog,
  installOverlayRecorder,
  installWorkerLog,
  loadFormatPure,
  makeDir,
  overlayEvents,
  postFormat,
  readTextFile,
  runCli,
  sourceFormatAttrs,
  stripSpace,
  waitForFile,
  waitFormatted,
  waitUntil,
  workerLog,
  writeExecutable,
  writeManifest,
  writeText,
  writeUnitSettings,
} from './_support.mjs';
import { runLargeFormatScenario } from './_format-06-large.mjs';
import { runStalledWorkerCancelScenario, runSystemFormatCancelScenario } from './_format-cancel.mjs';
import { assertFormatFamilyMatrix, assertPrettierOptionMatrix } from './_format-09-pure.mjs';
import { runPlg09ServerScenarios } from './_format-09-servers.mjs';

const NAV = {
  accept: 'text/html',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

async function fetchRaw(url, headers = NAV) {
  const response = await fetch(url, { headers, redirect: 'manual' });
  return { status: response.status, headers: response.headers, body: await response.text() };
}

/**
 * POST an oversized /_format body over a raw socket.
 *
 * The handler stops reading as soon as the extractor hits its 33 MiB cap and
 * replies 413. Closing the socket while request bytes are still unread turns
 * into a TCP reset, which can discard that response under load (fetch reports
 * `TypeError: fetch failed`, raw sockets report EPIPE). Send exactly the limit,
 * give the server time to consume it, then add the one byte that trips the cap:
 * nothing is left unread, so the real 413 response arrives reliably.
 */
async function postOversizedFormat(server, payload) {
  const url = new URL(`${server.url}/_format?__mirador=format`);
  const bodyLimit = 33 * 1024 * 1024;
  const chunkSize = 256 * 1024;
  return new Promise((resolve, reject) => {
    let settled = false;
    let req;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      req?.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    req = http.request(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(payload.length),
          connection: 'close',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => finish(null, { status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', (error) => finish(error));
      },
    );
    req.on('error', (error) => finish(error));
    const write = (chunk) => new Promise((done, fail) => {
      req.write(chunk, (error) => (error ? fail(error) : done()));
    });
    (async () => {
      try {
        for (let offset = 0; offset < bodyLimit; offset += chunkSize) {
          if (settled) return;
          await write(payload.subarray(offset, Math.min(offset + chunkSize, bodyLimit)));
        }
        // Let the server drain the accepted prefix and block waiting for more.
        await new Promise((done) => setTimeout(done, 800));
        if (settled) return;
        await write(payload.subarray(bodyLimit));
        req.end();
      } catch (error) {
        finish(error);
      }
    })();
  });
}

function formatFailureOf(response) {
  return response.json || {};
}

const FAKE_FORMATTER = `#!/bin/sh
mode="$1"; shift
case "$mode" in
  parse) /bin/cat >/dev/null; printf 'error: unexpected token' >&2; exit 2;;
  offline) /bin/cat >/dev/null; printf 'failed to fetch schema catalog' >&2; exit 1;;
  incompatible) /bin/cat >/dev/null; printf 'unsupported edition 2015' >&2; exit 1;;
  unknown) /bin/cat >/dev/null; printf 'exploded SECRET-TOKEN' >&2; exit 2;;
  invalid) /bin/cat >/dev/null; printf '\\377';;
  slow) /bin/cat >/dev/null; /bin/sleep 2; printf 'late';;
  big) /bin/cat >/dev/null; printf '123456789';;
  name) printf 'NAME:%s' "$1"; /bin/cat;;
  echo) /bin/cat;;
  hold) : > "$1"; /bin/sleep 0.6; /bin/cat;;
esac`;

async function writeFormatterManifest(pluginsDir, id, extension, args, timeoutMs) {
  await writeManifest(pluginsDir, `${id}.toml`, {
    id,
    name: `Test ${id}`,
    extensions: [extension],
    command: 'bin/fakefmt',
    args,
    timeoutMs,
  });
}

export const features = [
  {
    id: 'PLG-05',
    title: '格式化提供者、优先级与候选链',
    browser: false,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg05-work'));
      const root = ctx.fixtureRoot;
      const configDir = join(tmp, 'config');
      const bin = join(tmp, 'bin');
      const plugins = join(configDir, 'plugins');
      await makeDir(bin);
      await writeExecutable(join(bin, 'biome'), "#!/bin/sh\nprintf 'BIOME:'; /bin/cat");
      await writeExecutable(join(bin, 'clang-format'), "#!/bin/sh\nprintf 'CLANG:'; /bin/cat");
      await writeExecutable(join(plugins, 'bin', 'jsonfmt'), "#!/bin/sh\nprintf 'JSONFMT:'; /bin/cat");
      await writeExecutable(join(plugins, 'bin', 'javafmt'), "#!/bin/sh\nprintf 'JAVAFMT:'; /bin/cat");
      await writeExecutable(join(plugins, 'bin', 'xhtmlfmt'), "#!/bin/sh\nprintf 'XHTMLFMT:'; /bin/cat");
      await writeManifest(plugins, 'jsonfmt.toml', {
        id: 'jsonfmt', name: 'JSON Manifest', extensions: ['json', 'json5'], command: 'bin/jsonfmt',
      });
      await writeManifest(plugins, 'javafmt.toml', {
        id: 'javafmt', name: 'Java Manifest', extensions: ['java'], command: 'bin/javafmt',
      });
      await writeManifest(plugins, 'xhtmlfmt.toml', {
        id: 'xhtmlfmt', name: 'XHTML Manifest', extensions: ['xhtml'], command: 'bin/xhtmlfmt',
      });
      await writeExecutable(join(plugins, 'bin', 'markdownfmt'), `#!/bin/sh
printf 'MARKDOWNFMT:'; /bin/cat`);
      await writeManifest(plugins, 'markdownfmt.toml', {
        id: 'markdownfmt', name: 'Markdown Manifest', extensions: ['md'], command: 'bin/markdownfmt',
      });
      await writeExecutable(join(plugins, 'bin', 'batfmt'), "#!/bin/sh\nprintf 'BATFMT:'; /bin/cat");
      await writeManifest(plugins, 'batfmt.toml', {
        id: 'batfmt', name: 'Unknown Family Manifest', extensions: ['bat'], command: 'bin/batfmt',
      });
      await writeText(join(root, 'script.bat'), 'echo off\r\n');
      const env = { PATH: bin };
      const candidates = (html) => (sourceFormatAttrs(html)?.candidates || []).map((item) => item.provider);

      await withServer({ root, configDir, env, unitName: 'plg05' }, async (server) => {
        const json = await fetchText(`${server.url}/data.json`);
        const attrs = sourceFormatAttrs(json.text);
        t.eq('json primary provider is PATH biome', attrs?.provider, 'system-biome-json');
        t.eq('json primary engine is system', attrs?.engine, 'system');
        t.eq('json page exposes the json format family', attrs?.family, 'json');
        t.eq('json candidate chain is system > manifest > prettier', candidates(json.text), ['system-biome-json', 'plugin-jsonfmt', 'prettier-json']);
        const first = attrs.candidates[0];
        t.eq('system candidate carries system worker/language/family', [first.engine, first.worker, first.language, first.family, first.filename], ['system', 'system', 'json', 'json', 'data.json']);
        const second = attrs.candidates[1];
        t.eq('manifest candidate carries system worker and json family', [second.engine, second.worker, second.language, second.family], ['system', 'system', 'json', 'json']);
        const third = attrs.candidates[2];
        t.eq('prettier candidate carries core worker, parser and family', [third.engine, third.worker, third.language, third.family], ['prettier', 'core', 'json', 'json']);

        const json5 = await fetchText(`${server.url}/data.json5`);
        const json5Attrs = sourceFormatAttrs(json5.text);
        t.eq('json5 primary is the external manifest', json5Attrs?.provider, 'plugin-jsonfmt');
        t.eq('json5 exposes its own family on the page and every candidate', [json5Attrs?.family, ...json5Attrs.candidates.map((item) => item.family)], ['json5', 'json5', 'json5']);
        t.eq('json5 multi-extension manifest precedes prettier', candidates(json5.text), ['plugin-jsonfmt', 'prettier-json5']);

        const java = await fetchText(`${server.url}/Sample.java`);
        const javaAttrs = sourceFormatAttrs(java.text);
        t.eq('java primary provider is clang-format', javaAttrs?.provider, 'system-clang-format');
        t.eq('java family is shared by clang, manifest and prettier candidates', [javaAttrs?.family, ...javaAttrs.candidates.map((item) => item.family)], ['java', 'java', 'java', 'java']);
        t.eq('java candidate chain is clang > manifest > prettier', candidates(java.text), ['system-clang-format', 'plugin-javafmt', 'prettier-java']);

        const xhtml = await fetchText(`${server.url}/page.xhtml?raw=1`);
        const xhtmlAttrs = sourceFormatAttrs(xhtml.text);
        t.eq('xhtml primary is the external manifest', xhtmlAttrs?.provider, 'plugin-xhtmlfmt');
        t.eq('xhtml family maps both manifest and prettier html', [xhtmlAttrs?.family, ...xhtmlAttrs.candidates.map((item) => item.family)], ['html', 'html', 'html']);
        t.eq('xhtml chain is manifest > prettier', candidates(xhtml.text), ['plugin-xhtmlfmt', 'prettier-html']);

        const markdown = await fetchText(`${server.url}/notes.md?raw=1`);
        const markdownAttrs = sourceFormatAttrs(markdown.text);
        t.eq('markdown primary provider is PATH biome', markdownAttrs?.provider, 'system-biome');
        t.eq('markdown family covers system, manifest and prettier candidates', [markdownAttrs?.family, ...markdownAttrs.candidates.map((item) => item.family)], ['markdown', 'markdown', 'markdown', 'markdown']);
        t.eq('markdown chain is system > manifest > prettier', candidates(markdown.text), ['system-biome', 'plugin-markdownfmt', 'prettier-markdown']);

        const plain = await fetchText(`${server.url}/plain.txt`);
        const plainAttrs = sourceFormatAttrs(plain.text);
        t.eq('plain text has no provider or family attributes', [plainAttrs?.provider ?? null, plainAttrs?.family ?? null, plainAttrs?.candidates ?? []], [null, null, []]);
        t.excludes('plain text has no format button', plain.text, 'id="format-toggle"');
        t.excludes('plain text has no missing formatter notice', plain.text, 'source-format-note');

        const unknown = await fetchText(`${server.url}/script.bat`);
        const unknownAttrs = sourceFormatAttrs(unknown.text);
        t.eq('unknown manifest extension exposes no provider, family or candidates', [unknownAttrs?.provider ?? null, unknownAttrs?.family ?? null, unknownAttrs?.candidates ?? []], [null, null, []]);
        t.excludes('unknown manifest extension has no format button', unknown.text, 'id="format-toggle"');

        const biome = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: '{}' });
        t.eq('system provider executes the PATH biome', biome.text, 'BIOME:{}');
        const manifest = await postFormat(server, { provider: 'plugin-jsonfmt', filename: 'data.json5', content: '{}' });
        t.eq('manifest provider executes', manifest.text, 'JSONFMT:{}');
      });

      // No external provider: built-in Prettier is the only candidate.
      const builtinOnlyConfig = join(tmp, 'config-builtin');
      await makeDir(builtinOnlyConfig);
      await withServer(
        { root, configDir: builtinOnlyConfig, env: { PATH: join(tmp, 'empty') }, unitName: 'plg05builtin', noSettings: true },
        async (server) => {
          for (const [path, expected] of [
            ['/data.json', ['prettier-json']],
            ['/data.json5', ['prettier-json5']],
            ['/Sample.java', ['prettier-java']],
            ['/page.xhtml?raw=1', ['prettier-html']],
            ['/notes.md?raw=1', ['prettier-markdown']],
          ]) {
            const page = await fetchText(`${server.url}${path}`);
            t.eq(`${path} has only the built-in prettier candidate without external providers`, candidates(page.text), expected);
          }
        },
      );

      await writeUnitSettings(configDir, 'plg05off', [
        ['format-prettier', false],
        ['format-prettier-java', false],
      ]);
      await withServer(
        { root, configDir, env, unitName: 'plg05off', noSettings: true },
        async (server) => {
          const json = await fetchText(`${server.url}/data.json`);
          const jsonOff = sourceFormatAttrs(json.text);
          t.eq('prettier disabled keeps system primary', jsonOff?.provider, 'system-biome-json');
          t.eq('prettier disabled drops prettier candidate', candidates(json.text), ['system-biome-json', 'plugin-jsonfmt']);
          t.eq('json family survives disabling prettier', [jsonOff?.family, ...jsonOff.candidates.map((item) => item.family)], ['json', 'json', 'json']);
          const json5 = await fetchText(`${server.url}/data.json5`);
          const json5Off = sourceFormatAttrs(json5.text);
          t.eq('manifest takes over when prettier is disabled', json5Off?.provider, 'plugin-jsonfmt');
          t.eq('manifest-only chain for json5', candidates(json5.text), ['plugin-jsonfmt']);
          t.eq('json5 manifest family comes from the extension map', [json5Off?.family, json5Off?.candidates[0]?.family], ['json5', 'json5']);
          const java = await fetchText(`${server.url}/Sample.java`);
          t.eq('java prettier disabled keeps clang primary', sourceFormatAttrs(java.text)?.provider, 'system-clang-format');
          t.eq('java prettier disabled removes prettier-java', candidates(java.text), ['system-clang-format', 'plugin-javafmt']);
          const xhtml = await fetchText(`${server.url}/page.xhtml?raw=1`);
          const xhtmlOff = sourceFormatAttrs(xhtml.text);
          t.eq('xhtml falls to manifest when prettier is disabled', xhtmlOff?.provider, 'plugin-xhtmlfmt');
          t.eq('xhtml manifest-only chain', candidates(xhtml.text), ['plugin-xhtmlfmt']);
          t.eq('xhtml manifest family comes from the extension map', [xhtmlOff?.family, xhtmlOff?.candidates[0]?.family], ['html', 'html']);
          const markdown = await fetchText(`${server.url}/notes.md?raw=1`);
          t.eq('markdown disabled prettier leaves system tool', sourceFormatAttrs(markdown.text)?.provider, 'system-biome');
          t.eq('markdown chain loses prettier candidate but keeps manifest', candidates(markdown.text), ['system-biome', 'plugin-markdownfmt']);
        },
      );

      // Disabling both the external manifest and Prettier removes the entry.
      await writeUnitSettings(configDir, 'plg05none', [
        ['format-prettier', false],
        ['format-prettier-java', false],
        ['"plugin.jsonfmt"', false],
        ['"plugin.xhtmlfmt"', false],
      ]);
      await withServer(
        { root, configDir, env, unitName: 'plg05none', noSettings: true },
        async (server) => {
          const json5 = await fetchText(`${server.url}/data.json5`);
          const json5Attrs = sourceFormatAttrs(json5.text);
          t.eq('json5 has no provider when both manifest and prettier are disabled', [json5Attrs?.provider ?? null, json5Attrs?.family ?? null, json5Attrs?.candidates ?? []], [null, null, []]);
          t.excludes('json5 has no format button when both manifest and prettier are disabled', json5.text, 'id="format-toggle"');
          const xhtml = await fetchText(`${server.url}/page.xhtml?raw=1`);
          const xhtmlAttrs = sourceFormatAttrs(xhtml.text);
          t.eq('xhtml has no provider when both manifest and prettier are disabled', [xhtmlAttrs?.provider ?? null, xhtmlAttrs?.family ?? null, xhtmlAttrs?.candidates ?? []], [null, null, []]);
          t.excludes('xhtml has no format button when both manifest and prettier are disabled', xhtml.text, 'id="format-toggle"');
          const json = await fetchText(`${server.url}/data.json`);
          t.eq('json still exposes the PATH system tool when manifest and prettier are disabled', candidates(json.text), ['system-biome-json']);
        },
      );

    },
  },
  {
    id: 'PLG-06',
    title: '源码页格式化入口与临时格式化 UI',
    browser: true,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg06-work'));
      const root = ctx.fixtureRoot;
      const configDir = join(tmp, 'config');
      const bin = join(tmp, 'bin');
      const cancelMarker = join(tmp, 'cancel-marker');
      await makeDir(bin);
      await writeText(join(root, 'cancel.rs'), '// CANCEL\nfn main() {}\n');
      await writeExecutable(
        join(bin, 'rustfmt'),
        `#!/bin/sh
input=$(/bin/cat)
case "$input" in
  *SLOW*) /bin/sleep 0.7; printf '\\n%s' "$input";;
  *CANCEL*) /bin/sleep 1; /usr/bin/touch '${cancelMarker}'; printf '\\n%s' "$input";;
  *FAIL*) printf 'rustfmt exploded SECRET-TOKEN' >&2; exit 2;;
  *) printf '\\n%s' "$input";;
esac`,
      );
      await writeExecutable(join(bin, 'biome'), "#!/bin/sh\nprintf ' '; /bin/cat");
      await writeExecutable(
        join(bin, 'ruff'),
        `#!/bin/sh
input=$(/bin/cat)
case "$*" in
  *dedent.py*) printf 'def f():\\nif True:\\nreturn 1\\nreturn 2\\n';;
  *) printf '%s\\n' "$input";;
esac`,
      );
      const env = { PATH: bin };

      await withServer({ root, configDir, env, unitName: 'plg06', noSettings: true }, async (server) => {
        // Warm up the first process spawn so the anti-flash check observes a
        // genuinely fast formatter response (first cold spawn can exceed 180ms).
        const warmed = await postFormat(server, { provider: 'system-rustfmt', filename: 'warmup.rs', content: 'fn main() {}' });
        t.eq('formatter warms up before UI checks', warmed.status, 200);
        await ctx.withPage(async (page) => {
          // No provider: silent source page.
          await page.goto(`${server.url}/plain.txt`);
          await page.waitFor("document.querySelector('.source-wrap') !== null", 4000);
          t.eq('plain text has no format toggle', await page.evaluate("document.getElementById('format-toggle') === null"), true);
          t.eq('plain text shows no missing-formatter notice', await page.evaluate("document.querySelector('.source-format-note, [data-format-unsupported]') === null && !document.body.innerText.includes('无内置格式化器')"), true);
          t.eq('plain text has no provider attrs', (await page.evaluate("document.querySelector('.source-wrap')?.dataset.formatProvider || ''")), '');

          // Entry, toggle, cache, anchors, find, format-change event.
          await page.goto(`${server.url}/demo.rs#L2`);
          await page.waitFor("document.querySelector('.source-wrap #L2.target') !== null", 4000);
          t.eq('original line anchor is targeted before formatting', await page.evaluate("!!document.querySelector('.source-wrap:not(.source-format-view) #L2.target')"), true);
          const demoAttrs = sourceFormatAttrs(await page.html());
          t.eq('demo.rs exposes system-rustfmt with rust family', [demoAttrs?.provider, demoAttrs?.family, ...demoAttrs.candidates.map((item) => item.family)], ['system-rustfmt', 'rust', 'rust']);
          await installFetchLog(page);
          await installOverlayRecorder(page);
          await page.evaluate(`(() => {
            window.__formatEvents = 0;
            document.addEventListener('mirador:source-format-change', () => { window.__formatEvents += 1; });
          })()`);
          await clickFormat(page);
          t.eq('fast format shows no loading overlay', await waitFormatted(page), true);
          const firstInfo = await page.evaluate(`(() => {
            const view = document.querySelector('.source-format-view');
            const original = document.querySelector('.source-wrap:not(.source-format-view)');
            const button = document.getElementById('format-toggle');
            return {
              text: view?.querySelector('code')?.textContent || '',
              originalHidden: original?.hidden === true,
              formatted: document.body.dataset.sourceFormatted || '',
              label: button?.querySelector('span:not(.icon)')?.textContent || '',
              pressed: button?.getAttribute('aria-pressed') || '',
              tip: button?.dataset.tip || '',
              origAnchors: original?.querySelectorAll('[id^="L"]').length ?? -1,
              viewL2: !!view?.querySelector('#L2'),
              viewTarget: !!view?.querySelector('#L2.target'),
              viewOverlay: !!view?.querySelector('.source-target-line'),
              events: window.__formatEvents,
              ariaDisabled: button?.getAttribute('aria-disabled') || '',
            };
          })()`);
          t.eq('formatted view starts with whitespace-only change', firstInfo.text.startsWith('\nfn main()'), true);
          t.eq('original source is hidden while formatted', firstInfo.originalHidden, true);
          t.eq('body marks formatted mode', firstInfo.formatted, '1');
          t.eq('toggle label switches to original', [firstInfo.label, firstInfo.pressed, firstInfo.tip], ['原文', 'true', '原文']);
          t.eq('original line ids are parked while formatted', firstInfo.origAnchors, 0);
          t.eq('formatted view carries #L anchors', firstInfo.viewL2, true);
          t.eq('hash line target moves to formatted view', [firstInfo.viewTarget, firstInfo.viewOverlay], [true, true]);
          t.eq('format change event dispatches once', firstInfo.events, 1);
          t.eq('busy attribute is cleared after formatting', firstInfo.ariaDisabled, '');
          const firstFetch = await formatFetchLog(page);
          t.eq('one server format request is issued', firstFetch.length, 1);
          t.includes('format request uses internal marker', firstFetch[0].url, '/_format?__mirador=format');
          t.eq('format request uses POST', firstFetch[0].method, 'POST');
          t.includes('format request names primary provider', firstFetch[0].body, '"provider":"system-rustfmt"');
          t.includes('format request names filename', firstFetch[0].body, '"filename":"demo.rs"');
          t.eq('fast format never shows the loading overlay', (await overlayEvents(page)).length, 0);

          // Find marks follow the active view on format changes.
          await page.evaluate("document.getElementById('find-open').click()");
          await page.evaluate(`(() => { const input = document.getElementById('find-input'); input.value = 'println'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
          t.eq('find marks the formatted view', await page.waitFor("document.querySelectorAll('.source-format-view mark.find-hit').length > 0", 3000), true);

          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap')?.hidden === false", 3000);
          const toggledOff = await page.evaluate(`(() => {
            const original = document.querySelector('.source-wrap');
            const button = document.getElementById('format-toggle');
            return {
              formatted: document.body.dataset.sourceFormatted || '',
              l2: !!original.querySelector('#L2'),
              label: button.querySelector('span:not(.icon)')?.textContent || '',
              pressed: button.getAttribute('aria-pressed') || '',
            };
          })()`);
          t.eq('toggling off restores original view', [toggledOff.formatted, toggledOff.l2, toggledOff.label, toggledOff.pressed], ['', true, '格式化', 'false']);
          t.eq('find re-marks the original source', await page.waitFor("document.querySelectorAll('.source-wrap:not(.source-format-view) mark.find-hit').length > 0", 3000), true);
          t.eq('toggling off issues no new format request', (await formatFetchLog(page)).length, 1);

          await clickFormat(page);
          t.eq('second open uses cached formatted result', await waitFormatted(page), true);
          t.eq('cached formatted view reuses the first result', (await formattedText(page)).startsWith('\nfn main()'), true);
          t.eq('cached toggle issues no new request', (await formatFetchLog(page)).length, 1);
          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null", 3000);

          // One-shot search range targets survive a format toggle inside the 2.4s
          // highlight window and clear afterwards (hash already stripped).
          await page.evaluate(`location.hash = '#L2C5-9'`);
          await page.waitFor(`document.querySelectorAll('.source-target-match').length === 1 && location.hash === ''`, 4000);
          await clickFormat(page);
          t.eq('formatted view inherits the one-shot range highlight inside its 2.4s window', await waitFormatted(page), true);
          const formattedRange = await page.evaluate(`(() => ({ hash: location.hash, bands: document.querySelectorAll('.source-format-view .source-target-line').length, matches: document.querySelectorAll('.source-format-view .source-target-match').length }))()`);
          t.eq('the formatted view draws the range band and match with the hash already stripped', [formattedRange.hash, formattedRange.bands, formattedRange.matches], ['', 1, 1]);
          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
          t.eq('the one-shot range highlight clears after 2.4s once the original view is back', await page.waitFor(`document.querySelectorAll('.source-target-line, .source-target-match').length === 0`, 5000), true);

          await page.evaluate("document.getElementById('find-open').click()");

          // Formatting is temporary: a reload returns to the original view. A
          // formatted line number that also exists in the original (demo.rs has
          // L1..L3; this formatter prepends a newline so L3 exists in both
          // views) still targets the original line after reload.
          await clickFormat(page);
          t.eq('demo.rs formats again for the reload check', await waitFormatted(page), true);
          await page.evaluate(`document.querySelector('.source-format-view .gutter a#L3').click()`);
          t.eq('formatted demo.rs L3 selects the formatted view', await page.waitFor(`location.hash === '#L3' && document.querySelector('.source-format-view .gutter a.target')?.id === 'L3' && document.querySelectorAll('.source-format-view .source-target-line').length === 1`, 4000), true);
          await page.evaluate(`window.__formatReloadMarker = 'kept'`);
          await page.reload();
          t.eq('demo.rs reload returns to the original view and keeps the original L3 target', await page.waitFor(`typeof window.__formatReloadMarker === 'undefined' && document.body.dataset.sourceFormatted === undefined && document.querySelector('.source-format-view') === null && location.hash === '#L3' && document.querySelector('.source-wrap:not([hidden]) .gutter a.target')?.id === 'L3' && document.querySelectorAll('.source-wrap:not([hidden]) .source-target-line').length === 1`, 6000), true);

          // Slow formatter: delayed overlay, busy button, no duplicate request.
          await page.goto(`${server.url}/slow.rs`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          await installFetchLog(page);
          await installOverlayRecorder(page);
          await clickFormat(page);
          t.eq('slow format shows the delayed loading overlay', await page.waitFor("document.querySelector('.loading-overlay') !== null", 4000), true);
          const overlay = await page.evaluate(`(() => {
            const overlay = document.querySelector('.loading-overlay');
            const button = document.getElementById('format-toggle');
            return {
              message: overlay.querySelector('.loading-message')?.textContent || '',
              scene: overlay.querySelector('.scene')?.getAttribute('class') || '',
              sceneCount: overlay.querySelectorAll('.scene').length,
              cancelHidden: overlay.querySelector('.loading-cancel')?.hidden ?? null,
              cancelText: overlay.querySelector('.loading-cancel')?.textContent || '',
              cancelFocused: document.activeElement?.classList.contains('loading-cancel') || false,
              ariaDisabled: button.getAttribute('aria-disabled') || '',
              label: button.querySelector('span:not(.icon)')?.textContent || '',
              tip: button.dataset.tip || '',
            };
          })()`);
          t.eq('overlay explains formatting in product copy', overlay.message, '正在格式化…');
          t.includes('overlay uses the format scene', overlay.scene, 'sc-format');
          t.eq('overlay has exactly one scene', overlay.sceneCount, 1);
          t.eq('overlay offers 取消 without focusing it', [overlay.cancelHidden, overlay.cancelText, overlay.cancelFocused], [false, '取消', false]);
          t.eq('format button is busy while running', [overlay.ariaDisabled, overlay.label, overlay.tip], ['true', '格式化中…', '格式化中…']);
          await clickFormat(page);
          t.eq('slow format completes', await waitFormatted(page, 8000), true);
          await page.waitFor("document.querySelector('.loading-overlay') === null", 3000);
          const slowEvents = await overlayEvents(page);
          t.eq('slow overlay shows then hides', [slowEvents.filter((event) => event.type === 'show').length, slowEvents.filter((event) => event.type === 'hide').length], [1, 1]);
          t.eq('slow format issues exactly one request', (await formatFetchLog(page)).length, 1);
          t.eq('slow formatted view restores button label', await page.evaluate("document.getElementById('format-toggle').querySelector('span:not(.icon)')?.textContent || ''"), '原文');

          await runSystemFormatCancelScenario(t, page, server, cancelMarker);

          // Failure dialog keeps original bytes and allows retry.
          await page.goto(`${server.url}/fail.rs`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq('failing formatter opens the failure dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
          const failure = await page.evaluate(`(() => {
            const dialog = document.getElementById('format-failure-dialog');
            const original = document.querySelector('.source-wrap:not(.source-format-view)');
            return {
              title: dialog.querySelector('#format-failure-title')?.textContent || '',
              desc: dialog.querySelector('#format-failure-desc')?.textContent || '',
              text: dialog.textContent || '',
              buttons: Array.from(dialog.querySelectorAll('.format-failure-actions button')).map((button) => [button.dataset.formatFailure, button.textContent]),
              originalHidden: original?.hidden !== false,
              view: !!document.querySelector('.source-format-view'),
              active: document.activeElement?.dataset?.formatFailure || '',
            };
          })()`);
          t.eq('failure dialog uses product title', failure.title, '格式化未完成');
          t.eq('failure dialog shows classified message', failure.desc, '格式化器没有返回结果。');
          t.includes('failure dialog keeps the original visible', failure.originalHidden, false);
          t.eq('failure dialog does not create a formatted view', failure.view, false);
          t.excludes('failure dialog hides raw stderr', failure.text, 'rustfmt exploded');
          t.excludes('failure dialog hides stderr token', failure.text, 'SECRET-TOKEN');
          t.excludes('failure dialog has no settings command or long hint', failure.text, '设置页');
          t.eq('failure dialog offers only 确定', failure.buttons, [['keep', '确定']]);
          t.eq('failure dialog focuses 确定', failure.active, 'keep');
          t.eq('failure dialog has no conservative action', await page.evaluate(`!!document.querySelector('[data-format-failure="conservative"]')`), false);
          t.eq('failed attempt issues one request', (await formatFetchLog(page)).length, 1);

          await page.evaluate("document.querySelector('[data-format-failure=\"keep\"]').click()");
          await page.waitFor("document.getElementById('format-failure-dialog') === null", 3000);
          t.eq('closing failure dialog returns focus to format button', await page.waitFor("document.activeElement?.id === 'format-toggle'", 2000), true);
          t.eq('keeping original leaves source untouched', await page.evaluate("!!document.querySelector('.source-format-view') === false && document.querySelector('.source-wrap')?.hidden === false"), true);
          await clickFormat(page);
          t.eq('retry after failure opens the dialog again', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
          t.eq('retry issues a fresh request', (await formatFetchLog(page)).length, 2);
          await page.evaluate("document.querySelector('[data-format-failure=\"keep\"]').click()");
          await page.waitFor("document.getElementById('format-failure-dialog') === null", 3000);

          // Python: no indentation-sensitive content gate. A formatter that
          // preserves indentation succeeds; one that dedents the file is
          // adopted directly as the formatter output, and the original stays.
          await page.goto(`${server.url}/demo.py`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const pythonAttrs = sourceFormatAttrs(await page.html());
          t.eq('python page exposes system-ruff with python family', [pythonAttrs?.provider, pythonAttrs?.engine, pythonAttrs?.family, pythonAttrs?.candidates[0]?.family], ['system-ruff', 'system', 'python', 'python']);
          await clickFormat(page);
          t.eq('python formatting that preserves indentation succeeds', await waitFormatted(page, 6000), true);
          // PLG-06: the formatted view drops the formatter's single trailing newline
          // so the line count and anchors do not gain an extra empty line.
          t.eq('python formatted output keeps the original indentation', await page.evaluate("document.querySelector('.source-format-view code')?.textContent || ''"), 'def f():\n    x = 1\n    return x');
          t.eq('python success opens no failure dialog', await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);

          await page.goto(`${server.url}/dedent.py`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const dedentAttrs = sourceFormatAttrs(await page.html());
          t.eq('dedent page exposes system-ruff with python family', [dedentAttrs?.provider, dedentAttrs?.family, dedentAttrs?.candidates[0]?.family], ['system-ruff', 'python', 'python']);
          await clickFormat(page);
          t.eq('dedenting formatter output is adopted', await waitFormatted(page, 6000), true);
          const dedentInfo = await page.evaluate(`(() => {
            const view = document.querySelector('.source-format-view');
            const original = document.querySelector('.source-wrap:not(.source-format-view)');
            return {
              text: view?.querySelector('code')?.textContent || '',
              originalHidden: original?.hidden === true,
              originalText: original?.querySelector('.source .code code')?.textContent || '',
              formatted: document.body.dataset.sourceFormatted || '',
              dialog: document.getElementById('format-failure-dialog') === null,
            };
          })()`);
          t.eq('python dedent output is shown without a content failure', [dedentInfo.dialog, dedentInfo.text], [true, 'def f():\nif True:\nreturn 1\nreturn 2']);
          t.eq('python dedent formatted view hides the original', [dedentInfo.originalHidden, dedentInfo.formatted], [true, '1']);
          t.eq('python dedent keeps the original source intact', stripSpace(dedentInfo.originalText), stripSpace('def f():\n    if True:\n        return 1\n    return 2\n'));
          t.eq('python dedent never shows the removed content-failure copy', await page.evaluate("!document.body.innerText.includes('改写文件内容')"), true);
          await clickFormat(page);
          t.eq('python dedent toggling back restores the original indentation', await page.waitFor("document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false", 3000), true);
        }, { width: 1440, height: 900 });
      });

      await runLargeFormatScenario(t, ctx, { bin, configDir });

      // Lite source pages never mount a format entry.
      await withServer(
        { root, extraArgs: ['--max-preview', '20'], configDir, env, unitName: 'plg06lite', noSettings: true },
        async (server) => {
          await ctx.withPage(async (page) => {
            await page.goto(`${server.url}/demo.rs`);
            await page.waitFor("document.querySelector('.source-wrap') !== null", 4000);
            const lite = await page.evaluate(`(() => ({
              sourceLite: document.querySelector('.source-wrap')?.dataset.sourceLite || '',
              bodyLite: document.body.dataset.sourceLite || '',
              toggle: !!document.getElementById('format-toggle'),
              provider: document.querySelector('.source-wrap')?.dataset.formatProvider || '',
              islands: document.body.dataset.islands || '',
              minimap: !!document.querySelector('.minimap'),
              highlight: (document.documentElement.outerHTML || '').includes('/_assets/highlight.js'),
            }))()`);
            t.eq('lite source marks container and body', [lite.sourceLite, lite.bodyLite], ['1', '1']);
            t.eq('lite source has no format toggle', lite.toggle, false);
            t.eq('lite source has no provider attrs', lite.provider, '');
            t.eq('lite source islands omit source-related islands', [lite.islands.includes('source'), lite.islands.includes('minimap')], [false, false]);
            t.eq('lite source has no minimap or highlight assets', [lite.minimap, lite.highlight], [false, false]);
            await page.goto(`${server.url}/notes.md`);
            await page.waitFor("document.querySelector('.source-wrap') !== null", 4000);
            t.eq('oversized markdown uses lite source without format entry', await page.evaluate("document.querySelector('.source-wrap')?.dataset.sourceLite === '1' && document.getElementById('format-toggle') === null && !document.body.innerText.includes('markdown-body')"), true);
          });
        },
      );

    },
  },
  {
    id: 'PLG-07',
    title: '/_format 契约、系统格式化与错误分类',
    browser: false,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg07-work'));
      const root = ctx.fixtureRoot;
      const configDir = join(tmp, 'config');
      const bin = join(tmp, 'bin');
      const plugins = join(configDir, 'plugins');
      await makeDir(bin);
      await writeExecutable(join(plugins, 'bin', 'fakefmt'), FAKE_FORMATTER);
      await writeExecutable(
        join(bin, 'rustfmt'),
        `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "2024" ]; then
    printf 'error: let chains are only allowed in Rust 2024 or later' >&2
    exit 1
  fi
done
printf 'FALLBACK:'
/bin/cat`,
      );
      const marker = join(tmp, 'hold-started');
      const manifest = (id, extension, args, timeoutMs) =>
        writeFormatterManifest(plugins, id, extension, args, timeoutMs);
      await manifest('parse', 'parse', ['parse', '{filename}']);
      await manifest('offline', 'offline', ['offline', '{filename}']);
      await manifest('incompatible', 'incompatible', ['incompatible', '{filename}']);
      await manifest('unknown', 'unknown', ['unknown', '{filename}']);
      await manifest('invalid', 'invalid', ['invalid', '{filename}']);
      await manifest('slow', 'slow', ['slow', '{filename}'], 100);
      await manifest('big', 'big', ['big', '{filename}']);
      await manifest('name', 'name', ['name', '{filename}']);
      await manifest('echo', 'echo', ['echo', '{filename}']);
      await manifest('hold', 'hold', ['hold', marker, '{filename}']);
      const env = { PATH: bin };

      await withServer(
        { root, configDir, env, unitName: 'plg07', noSettings: true, extraArgs: ['--format-max-concurrency', '1'] },
        async (server) => {
          // Route and method contract.
          const getMarked = await fetch(`${server.url}/_format?__mirador=format`);
          t.eq('GET /_format marker is rejected', getMarked.status, 405);
          t.includes('GET /_format marker explains unsupported method', await getMarked.text(), '这个操作暂时不支持');
          t.eq('unmarked _format is an ordinary missing file', (await fetchText(`${server.url}/_format`)).status, 404);
          const postUnmarked = await fetch(`${server.url}/_format`, { method: 'POST', body: '{}' });
          t.eq('unmarked POST _format is not the internal route', postUnmarked.status, 405);
          await postUnmarked.body?.cancel?.();

          const badJson = await postFormat(server, {}, { rawBody: 'not json' });
          t.eq('malformed JSON body is rejected', badJson.status, 400);
          t.eq('malformed JSON error is product copy', badJson.text, '请求格式不正确');
          const missingProvider = await postFormat(server, { filename: 'x', content: 'x' });
          t.eq('missing provider field is rejected', missingProvider.status, 400);
          const unknown = await postFormat(server, { provider: 'no-such-provider', filename: 'x', content: 'x' });
          t.eq('unknown provider is rejected', unknown.status, 400);
          t.eq('unknown provider error is product copy', unknown.text, '找不到对应的格式化器');
          const prettier = await postFormat(server, { provider: 'prettier-json', filename: 'x.json', content: '{}' });
          t.eq('browser prettier provider is rejected by server', prettier.status, 400);
          t.eq('browser provider error is product copy', prettier.text, '该格式化器在浏览器端运行');

          // Success contract.
          const echoed = await postFormat(server, { provider: 'plugin-echo', filename: 'hello.echo', content: 'hello' });
          t.eq('successful formatting is 200', echoed.status, 200);
          t.includes('successful formatting is text/plain', echoed.contentType, 'text/plain');
          t.eq('successful formatting returns raw text', echoed.text, 'hello');
          const named = await postFormat(server, { provider: 'plugin-name', filename: 'nested/demo.name', content: 'x' });
          t.eq('manifest receives basename filename', named.text, 'NAME:demo.namex');

          // Classified failures and stderr redaction.
          const expected = [
            ['parse', '当前格式化器无法解析这个文件。', '文件可能使用了它暂不支持的语法或版本。'],
            ['offline', '格式化器尝试联网获取配置，已被阻止。', '请改用不需要联网的格式化器。'],
            ['incompatible', '当前格式化器的语言版本与这个文件不匹配。', '可在设置页选择兼容该语言版本的格式化器。'],
            ['unknown', '格式化器没有返回结果。', '可在设置页检查工具配置。'],
            ['invalid', '格式化器返回了无法识别的内容。', '可在设置页更换格式化器。'],
          ];
          for (const [mode, message, hint] of expected) {
            const response = await postFormat(server, { provider: `plugin-${mode}`, filename: `x.${mode}`, content: 'x' });
            const payload = formatFailureOf(response);
            t.eq(`${mode} failure is 422`, response.status, 422);
            t.eq(`${mode} failure kind`, payload.kind, mode);
            t.eq(`${mode} failure message`, payload.message, message);
            t.eq(`${mode} failure hint`, payload.hint, hint);
            t.eq(`${mode} failure has no extra fields`, Object.keys(payload).sort(), ['hint', 'kind', 'message']);
            t.eq(`${mode} failure never leaks raw stderr`, response.text.includes('SECRET-TOKEN') || response.text.includes('unexpected token') || response.text.includes('schema catalog'), false);
            t.eq(`${mode} failure omits raw stderr key`, response.text.includes('stderr'), false);
          }

          const slow = await postFormat(server, { provider: 'plugin-slow', filename: 'x.slow', content: 'x' });
          t.eq('slow tool times out with 422', slow.status, 422);
          t.eq('timeout kind', formatFailureOf(slow).kind, 'timeout');
          t.eq('timeout message includes timeout duration', formatFailureOf(slow).message, '格式化超时（100 ms）。');
          t.eq('timeout hint', formatFailureOf(slow).hint, '文件可能过大，或格式化器没有响应。');

          // Concurrency gate: second request is rejected while the only slot is held.
          const firstPromise = postFormat(server, { provider: 'plugin-hold', filename: 'x.hold', content: 'SLOW' });
          t.eq('slow request starts', await waitForFile(marker, 5000), true);
          const busy = await postFormat(server, { provider: 'plugin-hold', filename: 'x.hold', content: 'x' });
          t.eq('busy gate rejects concurrently', busy.status, 422);
          t.eq('busy failure kind', formatFailureOf(busy).kind, 'busy');
          t.eq('busy failure message', formatFailureOf(busy).message, '当前有格式化任务正在进行。');
          t.eq('busy failure hint', formatFailureOf(busy).hint, '请等当前任务完成后再试。');
          const held = await firstPromise;
          t.eq('held request completes after rejection', held.status, 200);
          t.eq('held request returns its formatted text', held.text, 'SLOW');

          // rustfmt edition fallback through the real system provider.
          const rust = await postFormat(server, { provider: 'system-rustfmt', filename: 'sample.rs', content: 'fn main() {}\n' });
          t.eq('rustfmt fallback succeeds', rust.status, 200);
          t.eq('rustfmt edition 2021 fallback output', rust.text, 'FALLBACK:fn main() {}\n');
        },
      );

      // Preview cap vs output cap vs success boundary.
      const smallConfig = join(tmp, 'small-config');
      const smallPlugins = join(smallConfig, 'plugins');
      await writeExecutable(join(smallPlugins, 'bin', 'fakefmt'), FAKE_FORMATTER);
      await writeFormatterManifest(smallPlugins, 'echo', 'echo', ['echo', '{filename}']);
      await writeFormatterManifest(smallPlugins, 'big', 'big', ['big', '{filename}']);
      const emptyBin = join(tmp, 'empty-bin');
      await makeDir(emptyBin);
      await withServer(
        {
          root,
          configDir: smallConfig,
          env: { PATH: emptyBin },
          unitName: 'plg07limits',
          noSettings: true,
          extraArgs: ['--max-preview', '64', '--format-max-output-bytes', '8'],
        },
        async (server) => {
          const preview = await postFormat(server, { provider: 'plugin-echo', filename: 'x.echo', content: 'a'.repeat(65) });
          t.eq('content above max-preview is rejected', preview.status, 413);
          t.eq('preview-limit error is distinct', preview.text, '文件超过预览上限，无法格式化');
          const exact = await postFormat(server, { provider: 'plugin-echo', filename: 'x.echo', content: '12345678' });
          t.eq('content at output cap succeeds', exact.status, 200);
          t.eq('content at output cap returned intact', exact.text, '12345678');
          const over = await postFormat(server, { provider: 'plugin-big', filename: 'x.big', content: 'x' });
          t.eq('stdout above output cap is rejected', over.status, 422);
          t.eq('output-cap failure kind', formatFailureOf(over).kind, 'output');
          t.eq('output-cap failure message', formatFailureOf(over).message, '格式化输出超过上限（8 字节）。');
          t.eq('output-cap failure hint', formatFailureOf(over).hint, '可在设置页调高「格式化输出上限」。');
          t.excludes('output-cap failure does not leak output', over.text, '123456789');
        },
      );

      // 32 MiB content hard cap and 33 MiB request body cap stay distinct.
      const hardConfig = join(tmp, 'hard-config');
      const hardPlugins = join(hardConfig, 'plugins');
      await writeExecutable(join(hardPlugins, 'bin', 'fakefmt'), FAKE_FORMATTER);
      await writeFormatterManifest(hardPlugins, 'echo', 'echo', ['echo', '{filename}']);
      await withServer(
        {
          root,
          configDir: hardConfig,
          env: { PATH: emptyBin },
          unitName: 'plg07hard',
          noSettings: true,
          extraArgs: ['--max-preview', '64M'],
        },
        async (server) => {
          const hard = await postFormat(server, {
            provider: 'plugin-echo', filename: 'hard.echo', content: 'a'.repeat(32 * 1024 * 1024 + 1),
          });
          t.eq('content above the 32 MiB hard cap is rejected', hard.status, 413);
          t.eq('hard-cap failure uses the preview-limit message', hard.text, '文件超过预览上限，无法格式化');
          // Exactly one byte over the extractor's 33 MiB cap, still valid JSON.
          const prefix = '{"provider":"plugin-echo","filename":"hard.echo","content":"';
          const suffix = '"}';
          const filler = 33 * 1024 * 1024 + 1 - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
          const oversized = Buffer.from(`${prefix}${'a'.repeat(filler)}${suffix}`);
          const body = await postOversizedFormat(server, oversized);
          t.eq('request body above 33 MiB is rejected by the extractor', body.status, 413);
          t.eq('body-limit failure uses the body message', body.text, '请求体过大');
        },
      );
    },
  },
  {
    id: 'PLG-08',
    title: 'Prettier Worker、Java 与语言覆盖',
    browser: true,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg08-work'));
      const root = ctx.fixtureRoot;
      const emptyBin = join(tmp, 'empty-bin');
      await makeDir(emptyBin);
      const env = { PATH: emptyBin };
      const readSource = (name) => readFile(join(ctx.fixtureRoot, 'format', name), 'utf8');

      await withServer({ root, configDir: join(tmp, 'config'), env, unitName: 'plg08' }, async (server) => {
        // CSP and asset exposure across origins.
        const dataPage = await fetchText(`${server.url}/format/data.json`);
        const csp = dataPage.headers.get('content-security-policy') || '';
        t.includes('CSP allows same-origin workers', csp, "worker-src 'self'");
        t.includes('CSP keeps nonce-only scripts', csp, "script-src 'nonce-");
        t.excludes('CSP does not allow self scripts', csp.replace("worker-src 'self'", ''), "script-src 'self'");
        t.excludes('CSP never allows blob workers', csp, 'blob:');
        for (const [name, mime] of [
          ['formatworker-core.js', 'text/javascript'],
          ['formatworker-java.js', 'text/javascript'],
          ['web-tree-sitter.wasm', 'application/wasm'],
          ['tree-sitter-java_orchard.wasm', 'application/wasm'],
        ]) {
          const asset = await fetch(`${server.url}/_assets/${name}?__mirador=asset`);
          t.eq(`main origin serves ${name}`, asset.status, 200);
          t.includes(`main origin MIME for ${name}`, asset.headers.get('content-type') || '', mime);
          await asset.body?.cancel?.();
          const settingsAsset = await fetch(`${server.settingsUrl}/_assets/${name}?__mirador=asset`);
          t.eq(`settings origin does not expose ${name}`, settingsAsset.status, 404);
          await settingsAsset.body?.cancel?.();
        }
        const settingsApp = await fetch(`${server.settingsUrl}/_assets/app.js?__mirador=asset`);
        t.eq('settings origin still serves app.js', settingsApp.status, 200);
        await settingsApp.body?.cancel?.();

        await ctx.withPage(async (page) => {
          // Core worker: JSON.
          await page.goto(`${server.url}/format/data.json`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const jsonAttrs = sourceFormatAttrs(await page.html());
          t.eq('json maps to core prettier worker', [jsonAttrs?.provider, jsonAttrs?.worker, jsonAttrs?.language], ['prettier-json', 'core', 'json']);
          await installWorkerLog(page);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq('json formats in the core worker', await waitFormatted(page, 9000), true);
          const jsonText = await formattedText(page);
          t.includes('json output expands nested values', jsonText, '"name": "mirador"');
          t.includes('json output keeps array items on lines', jsonText, '    1,');
          const jsonWorkers = await workerLog(page);
          t.eq('core worker is loaded as a module worker from versioned asset URL', jsonWorkers.length, 1);
          t.includes('core worker URL keeps internal marker', jsonWorkers[0].url, '/_assets/formatworker-core.js?__mirador=asset&v=');
          t.eq('worker is instantiated as module', jsonWorkers[0].type, 'module');
          t.eq('browser formatting does not hit /_format', (await formatFetchLog(page)).length, 0);

          // Java worker: separate bundle + WASM.
          await page.goto(`${server.url}/format/Sample.java`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const javaAttrs = sourceFormatAttrs(await page.html());
          t.eq('java maps to java prettier worker', [javaAttrs?.provider, javaAttrs?.worker, javaAttrs?.language], ['prettier-java', 'java', 'java']);
          t.eq('java has only the java provider candidate', javaAttrs.candidates.map((c) => c.provider), ['prettier-java']);
          await installWorkerLog(page);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq('java formats in the java worker', await waitFormatted(page, 12000), true);
          const javaText = await formattedText(page);
          t.includes('java output formats class body', javaText, 'public class Sample {');
          t.includes('java output indents members', javaText, '  private int x = 1;');
          t.eq('java output preserves content tokens', stripSpace(javaText), stripSpace(await readSource('Sample.java')));
          const javaWorkers = await workerLog(page);
          t.eq('java worker is loaded independently from core', javaWorkers.length, 1);
          t.includes('java worker URL uses the java bundle', javaWorkers[0].url, '/_assets/formatworker-java.js?__mirador=asset&v=');
          t.eq('java worker is a module worker', javaWorkers[0].type, 'module');
          t.eq('java formatting does not load the core worker', javaWorkers.some((worker) => worker.url.includes('formatworker-core.js')), false);
          t.eq('java formatting does not hit /_format', (await formatFetchLog(page)).length, 0);

          // Language coverage: real browser Prettier output for layout-only samples.
          const languages = [
            ['/format/page.xhtml?raw=1', 'prettier-html', 'html', 'core', 'page.xhtml', 'xmlns="http://www.w3.org/1999/xhtml"', 'html'],
            ['/format/notes.md?raw=1', 'prettier-markdown', 'markdown', 'core', 'notes.md', '# Format Markdown', 'markdown'],
            ['/format/doc.mdx', 'prettier-mdx', 'mdx', 'core', 'doc.mdx', '# MDX Fixture', 'markdown'],
            ['/format/schema.xsd', 'prettier-xml', 'xml', 'core', 'schema.xsd', '<xs:schema', 'xml'],
            ['/format/clean.ts', 'prettier-typescript', 'typescript', 'core', 'clean.ts', 'export interface User {', 'clike'],
            ['/format/config.yaml', 'prettier-yaml', 'yaml', 'core', 'config.yaml', 'name: mirador', 'yaml'],
            ['/format/styles.css', 'prettier-css', 'css', 'core', 'styles.css', '@media', 'css'],
            ['/format/.editorconfig', 'prettier-ini', 'ini', 'core', '.editorconfig', 'indent_style', 'ini'],
          ];
          for (const [url, provider, language, worker, file, expected, family] of languages) {
            await page.goto(`${server.url}${url}`);
            await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
            const attrs = sourceFormatAttrs(await page.html());
            t.eq(`${file} provider`, [attrs?.provider, attrs?.language, attrs?.worker], [provider, language, worker]);
            t.eq(`${file} family`, [attrs?.family, ...attrs.candidates.map((item) => item.family)], [family, family]);
            await installWorkerLog(page);
            await clickFormat(page);
            const done = await waitFormatted(page, 10000);
            t.eq(`${file} formats via browser worker`, done, true);
            if (!done) continue;
            const text = await formattedText(page);
            t.includes(`${file} output keeps known content`, text, expected);
            t.eq(`${file} output preserves non-whitespace tokens`, stripSpace(text), stripSpace(await readSource(file)));
            t.eq(`${file} has no failure dialog`, await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
            t.includes(`${file} uses core worker`, (await workerLog(page))[0]?.url || '', 'formatworker-core.js');
          }

          // Dot-properties separator normalization is adopted directly: the
          // content gate is gone, so Prettier's colon → equals rewrite is shown
          // in the formatted view while the original keeps its colon bytes.
          await page.goto(`${server.url}/format/app.env`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const envAttrs = sourceFormatAttrs(await page.html());
          t.eq('dot-properties uses the properties family', [envAttrs?.provider, envAttrs?.language, envAttrs?.family, envAttrs?.candidates[0]?.family], ['prettier-dot-properties', 'dot-properties', 'properties', 'properties']);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq('dot-properties colon rewrite formats successfully', await waitFormatted(page, 9000), true);
          const envFormatted = await formattedText(page);
          t.includes('dot-properties formatted output uses the equals separator', envFormatted, 'APP_PORT = 8000');
          t.excludes('dot-properties formatted output no longer uses the colon separator', envFormatted, 'APP_PORT: 8000');
          t.eq('dot-properties formatting opens no failure dialog', await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
          t.eq('dot-properties formatting never shows the removed content-failure copy', await page.evaluate("!document.body.innerText.includes('改写文件内容')"), true);
          t.eq('dot-properties formatting never calls the server endpoint', (await formatFetchLog(page)).length, 0);
          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
          const envOriginal = await page.evaluate("document.querySelector('.source-wrap:not(.source-format-view) .source .code code')?.textContent || ''");
          t.includes('dot-properties original keeps the colon separator', envOriginal, 'APP_PORT: 8000');
          t.eq('dot-properties original bytes are kept', stripSpace(envOriginal), stripSpace(await readSource('app.env')));

          // No built-in provider: silent pages.
          for (const name of ['deploy.sh', 'legacy.dtd', 'script.bat', 'plain.txt']) {
            await page.goto(`${server.url}/format/${name}`);
            t.eq(`${name} has no format toggle`, await page.evaluate("document.getElementById('format-toggle') === null"), true);
            t.eq(`${name} shows no missing-formatter notice`, await page.evaluate("document.querySelector('.source-format-note, [data-format-unsupported]') === null && !document.body.innerText.includes('无内置格式化器')"), true);
            const attrs = sourceFormatAttrs(await page.html());
            t.eq(`${name} has no provider or family attr`, [attrs?.provider ?? null, attrs?.family ?? null, attrs?.candidates ?? []], [null, null, []]);
          }

          // Worker script failure surfaces the failure dialog; retry recovers.
          await page.goto(`${server.url}/format/data.json`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          await installFetchLog(page);
          await page.send('Fetch.enable', {
            patterns: [{ urlPattern: '*formatworker-core.js*', requestStage: 'Request' }],
          });
          page.cdp.on('Fetch.requestPaused', (params) => {
            page.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' }).catch(() => {});
          });
          await clickFormat(page);
          t.eq('blocked worker opens the failure dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 8000), true);
          const workerFailure = await page.evaluate(`(() => ({
            title: document.getElementById('format-failure-title')?.textContent || '',
            desc: document.getElementById('format-failure-desc')?.textContent || '',
            view: !!document.querySelector('.source-format-view'),
            originalHidden: document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === true,
          }))()`);
          t.eq('worker failure uses product title', workerFailure.title, '格式化未完成');
          t.eq('worker script failure classifies as parse', workerFailure.desc, '当前格式化器无法解析这个文件。');
          t.eq('worker failure keeps the original source', [workerFailure.view, workerFailure.originalHidden], [false, false]);
          await page.evaluate("document.querySelector('[data-format-failure=\"keep\"]').click()");
          await page.waitFor("document.getElementById('format-failure-dialog') === null", 3000);
          await page.send('Fetch.disable').catch(() => {});
          await clickFormat(page);
          t.eq('retry after unblocking the worker succeeds', await waitFormatted(page, 9000), true);
          t.eq('retry never calls the server endpoint', (await formatFetchLog(page)).length, 0);

          await runStalledWorkerCancelScenario(t, page, server);
        }, { width: 1440, height: 900 });
      });

      // Independent plugin disables for core Prettier and Jane Prettier Java.
      const offConfig = join(tmp, 'off-config');
      await writeUnitSettings(offConfig, 'nojava', [['format-prettier-java', false]]);
      await writeUnitSettings(offConfig, 'nocore', [['format-prettier', false]]);
      await withServer(
        { root, configDir: offConfig, env, unitName: 'nojava', noSettings: true },
        async (server) => {
          const java = await fetchText(`${server.url}/format/Sample.java`);
          t.eq('java prettier disabled removes java provider', sourceFormatAttrs(java.text)?.provider ?? null, null);
          t.excludes('java prettier disabled removes format button', java.text, 'id="format-toggle"');
          const json = await fetchText(`${server.url}/format/data.json`);
          t.eq('core prettier stays enabled when java disabled', sourceFormatAttrs(json.text)?.provider, 'prettier-json');
        },
      );
      await withServer(
        { root, configDir: offConfig, env, unitName: 'nocore', noSettings: true },
        async (server) => {
          const java = await fetchText(`${server.url}/format/Sample.java`);
          t.eq('java prettier stays enabled when core disabled', sourceFormatAttrs(java.text)?.provider, 'prettier-java');
          for (const path of ['/format/data.json', '/format/notes.md?raw=1', '/format/schema.xsd', '/format/clean.ts']) {
            const page = await fetchText(`${server.url}${path}`);
            t.eq(`core prettier disabled removes provider for ${path}`, sourceFormatAttrs(page.text)?.provider ?? null, null);
            t.excludes(`core prettier disabled removes toggle for ${path}`, page.text, 'id="format-toggle"');
          }
        },
      );
    },
  },
  {
    id: 'PLG-09',
    title: '格式化器选择、回退与失败恢复',
    browser: true,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg09-work'));
      const root = ctx.fixtureRoot;
      const pure = await loadFormatPure(tmp);
      assertFormatFamilyMatrix(t, pure);
      assertPrettierOptionMatrix(t, pure);
      await runPlg09ServerScenarios(t, ctx, { tmp, root });
    },
  },
  {
    id: 'PLG-10',
    title: '格式化输出、并发、超时与上传限制',
    browser: true,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg10-work'));
      const root = ctx.fixtureRoot;
      const binary = ctx.binary;
      const baseEnv = { MIRADOR_CONFIG_DIR: join(tmp, 'cli-config') };

      // CLI validation for the format limits.
      for (const [args, expected] of [
        [['--format-max-output-bytes', '0'], '格式化输出上限必须大于 0'],
        [['--format-max-concurrency', '0'], '格式化并发数必须大于 0'],
        [['--format-max-concurrency', '17'], '格式化并发数不能超过 16'],
        [['--format-max-output-bytes', 'abc'], '--format-max-output-bytes'],
      ]) {
        const result = runCli(binary, ['run', 'invalid', '--root', root, '--port', String(await freePort()), ...args], { env: baseEnv });
        t.eq(`CLI rejects ${args.join(' ')}`, result.status !== 0 && `${result.stderr || ''}${result.stdout || ''}`.includes(expected), true);
      }
      t.eq('rejected CLI limits start no run unit or service', await readRuntimeRecords(baseEnv.MIRADOR_CONFIG_DIR), []);

      // CLI limits drive output cap, preview cap, concurrency and timeout.
      const marker = join(tmp, 'biome-hold');
      const bin = join(tmp, 'bin');
      await makeDir(bin);
      await writeExecutable(
        join(bin, 'biome'),
        `#!/bin/sh
input=$(/bin/cat)
case "$input" in
  *SLOW*) : > "${marker}"; /bin/sleep 0.6; printf '%s' "$input";;
  *BIGOUT*) printf '123456789';;
  *) printf '%s' "$input";;
esac`,
      );
      const configDir = join(tmp, 'config');
      await withServer(
        {
          root,
          configDir,
          env: { PATH: bin },
          unitName: 'plg10',
          extraArgs: [
            '--format-max-output-bytes', '8',
            '--format-max-concurrency', '1',
            '--max-preview', '8',
          ],
        },
        async (server) => {
          const preview = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: 'a'.repeat(9) });
          t.eq('--max-preview rejects content before formatting', preview.status, 413);
          t.eq('preview cap message differs from output cap', preview.text, '文件超过预览上限，无法格式化');
          const atCap = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: '12345678' });
          t.eq('content within preview and output caps succeeds', atCap.status, 200);
          const output = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: 'BIGOUT' });
          t.eq('stdout above --format-max-output-bytes is rejected', output.status, 422);
          t.eq('CLI output cap is reflected in failure message', formatFailureOf(output).message, '格式化输出超过上限（8 字节）。');
          const first = postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: 'SLOW' });
          t.eq('slow formatter starts', await waitForFile(marker, 5000), true);
          const second = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: 'x' });
          t.eq('--format-max-concurrency 1 rejects a second request', [second.status, formatFailureOf(second).kind], [422, 'busy']);
          const held = await first;
          t.eq('first concurrent request completes', [held.status, held.text], [200, 'SLOW']);
          const settings = await fetchText(`${server.url}/tiny.json`);
          t.eq('CLI limits do not disable built-in prettier candidates', sourceFormatAttrs(settings.text)?.candidates.some((c) => c.provider === 'prettier-json'), true);
        },
      );

      // Settings page: save in place keeps old limits; restart applies them.
      const settingsBin = join(tmp, 'settings-bin');
      const settingsMarker = join(tmp, 'settings-hold');
      await makeDir(settingsBin);
      await writeExecutable(
        join(settingsBin, 'biome'),
        `#!/bin/sh
input=$(/bin/cat)
case "$input" in
  *SLOW*) : > "${settingsMarker}"; /bin/sleep 0.6; printf '%s' "$input";;
  *) printf '%s' "$input";;
esac`,
      );
      const settingsDir = join(tmp, 'settings-config');
      await withServer(
        { root, configDir: settingsDir, env: { PATH: settingsBin }, unitName: 'limitsunit' },
        async (server) => {
          await ctx.withPage(async (page) => {
            await page.goto(newSettingsLink(server));
            await page.waitFor("document.getElementById('settings-page') !== null", 5000);
            const defaults = await page.evaluate(`(() => ({
              value: document.querySelector('input[name="format_max_output_bytes_value"]')?.value,
              unit: document.querySelector('select[name="format_max_output_bytes_unit"]')?.value,
              concurrency: document.querySelector('input[name="format_max_concurrency"]')?.value,
              group: Array.from(document.querySelectorAll('details.settings-group')).some((group) => group.querySelector('.settings-summary-title')?.textContent === '资源限制'),
              zeroCopy: document.body.innerText.includes('0 不表示不限制'),
            }))()`);
            t.eq('settings shows default output cap as 32 MB', [defaults.value, defaults.unit], ['32', 'M']);
            t.eq('settings shows default formatter concurrency 2', defaults.concurrency, '2');
            t.eq('settings exposes the resource limits group', [defaults.group, defaults.zeroCopy], [true, true]);
            await page.evaluate(`(() => {
              const open = (name, value, unit) => {
                const input = document.querySelector('input[name="' + name + '_value"]');
                input.value = value;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                if (unit) {
                  const select = document.querySelector('select[name="' + name + '_unit"]');
                  select.value = unit;
                  select.dispatchEvent(new Event('change', { bubbles: true }));
                }
              };
              open('format_max_output_bytes', '8', 'B');
              const concurrency = document.querySelector('input[name="format_max_concurrency"]');
              concurrency.value = '1';
              concurrency.dispatchEvent(new Event('input', { bubbles: true }));
            })()`);
            await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
            await page.waitFor("document.getElementById('settings-confirm-dialog')?.open === true", 3000);
            await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
            t.eq('in-place limits save succeeds', await page.waitFor("document.getElementById('mirador-toast')?.textContent === '保存成功'", 4000), true);
            t.includes('in-place limits save persists output cap', await readTextFile(server.settingsPath), 'format_max_output_bytes = "8"');
            t.includes('in-place limits save persists concurrency', await readTextFile(server.settingsPath), 'format_max_concurrency = 1');
            const beforeRestart = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: '123456789' });
            t.eq('saved limits are not applied before restart', beforeRestart.status, 200);
            await page.reload();
            await page.waitFor("document.getElementById('settings-page') !== null", 5000);
            await page.evaluate("document.querySelector('button[value=\"restart\"]').click()");
            const restarted = await waitUntil(async () => {
              try {
                const records = await readRuntimeRecords(server.configDir);
                if (!records.some((record) => record.code !== server.runtimeCode && record.main_port === server.port)) return false;
                const res = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: '123456789' });
                return res.status === 422;
              } catch {
                return false;
              }
            }, 12000);
            t.eq('restart applies the saved output cap', restarted, true);
            const over = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: '123456789' });
            t.eq('saved output cap rejects 9 bytes', [over.status, formatFailureOf(over).kind], [422, 'output']);
            t.eq('saved output cap message', formatFailureOf(over).message, '格式化输出超过上限（8 字节）。');
            const atCap = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: '12345678' });
            t.eq('saved output cap boundary allows 8 bytes', atCap.status, 200);
            const first = postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: 'SLOW' });
            t.eq('post-restart slow formatter starts', await waitForFile(settingsMarker, 5000), true);
            const second = await postFormat(server, { provider: 'system-biome-json', filename: 'data.json', content: 'x' });
            t.eq('saved concurrency 1 rejects a second request', [second.status, formatFailureOf(second).kind], [422, 'busy']);
            const held = await first;
            t.eq('post-restart first request succeeds', [held.status, held.text], [200, 'SLOW']);
            await page.goto(newSettingsLink(server));
            await page.waitFor("document.getElementById('settings-page') !== null", 5000);
            const savedFields = await page.evaluate(`(() => ({
              value: document.querySelector('input[name="format_max_output_bytes_value"]')?.value,
              unit: document.querySelector('select[name="format_max_output_bytes_unit"]')?.value,
              concurrency: document.querySelector('input[name="format_max_concurrency"]')?.value,
            }))()`);
            t.eq('settings page shows saved output cap and concurrency after restart', [savedFields.value, savedFields.unit, savedFields.concurrency], ['8', 'B', '1']);
          }, { width: 1440, height: 900 });
        },
      );

      // Global upload cap: default 256 MB, >0, oversize 413, same-save raise.
      const uploadConfigDir = await makeDir(join(ctx.fixtureTempDir, 'plg10-upload'));
      await withServer(
        { root, configDir: uploadConfigDir, env: { PATH: join(tmp, 'empty') }, unitName: 'upload' },
        async (server) => {
          const link = newGlobalSettingsLink(server);
          const opened = await openSettingsLink(link);
          const clean = `${new URL(link).origin}/settings?__mirador=settings`;
          const html = (await fetchText(clean, { headers: { cookie: opened.cookie } })).text;
          const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1] || '';
          const pluginsRevision = /name="plugins_revision" value="([^"]*)"/.exec(html)?.[1] || '';
          t.eq('global page exposes upload cap default 256 MB', html.includes('name="format_max_upload_bytes_value"') && html.includes('value="256"'), true);
          t.eq('global page exposes upload cap unit', html.includes('name="format_max_upload_bytes_unit"'), true);
          t.eq('global page exposes csrf and plugins revision', csrf.length > 0 && pluginsRevision.length > 0, true);
          t.eq('global page has no trust fields', html.includes('trust_revision') || html.includes('Trust 与安全级别'), false);
          const uploadBytes = `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "biome 1.0.0"; exit 0; fi\n${'#'.repeat(64)}\n`;
          // One slot, one value: a new path submitted with a file is rejected
          // before anything is written.
          const conflictForm = new FormData();
          conflictForm.append('csrf', csrf);
          conflictForm.append('plugins_revision', pluginsRevision);
          conflictForm.append('formatter_path_biome', '/opt/conflict-biome');
          conflictForm.append('formatter_file_biome', new Blob([uploadBytes], { type: 'application/octet-stream' }), 'biome');
          const conflict = await fetch(clean, { method: 'POST', headers: { cookie: opened.cookie, accept: 'application/json' }, body: conflictForm, redirect: 'manual' });
          const conflictBody = await conflict.json();
          t.eq('new formatter path + file is rejected without writing config or tools', [
            conflict.status, conflictBody.error, conflictBody.field,
            await stat(join(uploadConfigDir, 'tools')).then(() => true).catch(() => false),
            await stat(join(uploadConfigDir, 'plugins.toml')).then(() => true).catch(() => false),
          ], [400, '格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。', 'formatter_path_biome', false, false]);
          const postGlobal = async (limitValue, withFile) => {
            const form = new FormData();
            form.append('csrf', csrf);
            form.append('plugins_revision', pluginsRevision);
            if (limitValue != null) {
              form.append('format_max_upload_bytes_value', String(limitValue));
              form.append('format_max_upload_bytes_unit', 'B');
            }
            if (withFile) {
              form.append('formatter_file_biome', new Blob([uploadBytes], { type: 'application/octet-stream' }), 'biome');
            }
            return fetch(clean, { method: 'POST', headers: { cookie: opened.cookie }, body: form, redirect: 'manual' });
          };
          const rejected = await postGlobal(16, true);
          t.eq('upload above the same-save cap is rejected', rejected.status, 413);
          t.includes('upload rejection names the limit', await rejected.text(), '可执行文件超过上传上限（16 字节）');
          t.eq('rejected upload writes no tools directory', await stat(join(uploadConfigDir, 'tools')).then(() => true).catch(() => false), false);
          const raised = await postGlobal(1024, true);
          t.eq('raising the upload cap in the same save accepts the file', raised.status, 303);
          t.includes('same-save upload cap persists to plugins.toml', await readTextFile(join(uploadConfigDir, 'plugins.toml')), 'format_max_upload_bytes = "1024"');
          const tools = await readdir(join(uploadConfigDir, 'tools'));
          t.eq('uploaded tool is written with a content hash', tools.length === 1 && tools[0].startsWith('biome-'), true);
          t.eq('uploaded tool keeps the uploaded bytes', await readTextFile(join(uploadConfigDir, 'tools', tools[0])), uploadBytes);
          if (process.platform !== 'win32') {
            t.eq('tools directory is 0755', (await stat(join(uploadConfigDir, 'tools'))).mode & 0o777, 0o755);
          }
          t.eq('global save keeps plugins.lock', await stat(join(uploadConfigDir, 'plugins.lock')).then(() => true).catch(() => false), true);
        },
      );

      // --from inherits run-unit plugin switches but not the global tool path.
      const fromConfig = join(tmp, 'from-config');
      const fromBin = join(tmp, 'from-bin');
      const fromTool = await writeExecutable(
        join(fromConfig, 'custom', 'rustfmt-from'),
        "#!/bin/sh\nprintf 'FROM-GLOBAL:'; /bin/cat",
      );
      await makeDir(fromBin);
      await writeText(join(fromConfig, 'plugins.toml'), `[formatter_paths]\nrustfmt = ${JSON.stringify(fromTool)}\n`);
      await writeUnitSettings(fromConfig, 'from-a', [['format-prettier', false]]);
      await withServer(
        { root, configDir: fromConfig, env: { PATH: fromBin }, unitName: 'from-a', noSettings: true },
        async (server) => {
          const page = await fetchText(`${server.url}/demo.rs`);
          t.includes('source unit sees global formatter path', page.text, 'data-format-provider="system-rustfmt"');
          t.includes('source unit keeps built-in highlight assets', page.text, '/_assets/highlight.js');
          const json = await fetchText(`${server.url}/data.json`);
          t.excludes('source unit keeps prettier switched off', json.text, 'data-format-provider="prettier-json"');
        },
      );
      await rm(join(fromConfig, 'plugins.toml'), { force: true });
      await withServer(
        { root, configDir: fromConfig, env: { PATH: fromBin }, unitName: 'from-b', noSettings: true, extraArgs: ['--from', 'from-a'] },
        async (server) => {
          const saved = await readTextFile(server.settingsPath);
          t.includes('--from copies run-unit plugin switches', saved, 'format-prettier = false');
          t.excludes('--from does not copy global tool paths', saved, 'formatter_paths');
          const page = await fetchText(`${server.url}/demo.rs`);
          t.excludes('--from unit does not inherit global rustfmt path', page.text, 'data-format-provider="system-rustfmt"');
          t.includes('--from unit keeps built-in highlight assets', page.text, '/_assets/highlight.js');
          const json = await fetchText(`${server.url}/data.json`);
          t.excludes('--from unit inherits formatter switch', json.text, 'data-format-provider="prettier-json"');
          t.includes('--from unit keeps source page readable', page.text, 'fn main');
        },
      );
    },
  },
];
