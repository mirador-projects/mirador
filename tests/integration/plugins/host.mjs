import { join } from 'node:path';
import { fetchText, newSettingsLink, readRuntimeRecords, waitHttp, withServer } from '../../support/harness.mjs';
import {
  fetchSettingsHtml,
  issueSettingsLink,
  makeDir,
  postFormat,
  readTextFile,
  tempDir,
  waitUntil,
  writeExecutable,
  writeManifest,
  writeText,
  writeUnitSettings,
} from './_support.mjs';

const NAV = {
  accept: 'text/html',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

async function fetchRaw(url, headers = NAV) {
  const response = await fetch(url, { headers, redirect: 'manual' });
  const body = await response.text();
  return { status: response.status, headers: response.headers, body };
}

function toggleInPage(page, name, checked) {
  return page.evaluate(`(() => {
    const box = document.querySelector('input[name=${JSON.stringify(name)}]');
    if (!box) return false;
    box.checked = ${checked ? 'true' : 'false'};
    box.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
}

async function clickSaveAndConfirm(page, action) {
  await page.evaluate(`document.querySelector('button[value=${JSON.stringify(action)}]').click()`);
  await page.waitFor("document.getElementById('settings-confirm-dialog')?.open === true", 3000);
  await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
}

function cardSnapshotScript(ids) {
  return `(() => {
    const cards = Array.from(document.querySelectorAll('#settings-plugins .plugin-card'));
    const byId = (id) => cards.find((card) => card.querySelector('.plugin-id')?.textContent === id);
    const info = (id) => {
      const card = byId(id);
      if (!card) return null;
      return {
        text: card.textContent || '',
        status: card.querySelector('.plugin-status')?.textContent || '',
        reason: card.querySelector('.plugin-reason')?.textContent || '',
        alert: card.querySelector('.fmt-card-alert')?.textContent || '',
        deps: card.querySelector('.plugin-deps')?.textContent || '',
        offDeps: card.querySelectorAll('.plugin-dep.is-off').length,
        depTip: card.querySelector('.plugin-deps .settings-help')?.getAttribute('data-tip') || '',
        checked: card.querySelector('input[type="checkbox"]')?.checked ?? null,
        locked: !!card.querySelector('.plugin-locked'),
        helpTrigger: !!card.querySelector('.field-help-trigger'),
        helpPanel: (() => {
          const trigger = card.querySelector('.field-help-trigger');
          const panel = trigger ? document.getElementById(trigger.getAttribute('aria-controls') || '') : null;
          return panel ? { role: panel.getAttribute('role'), hidden: panel.hidden, length: (panel.textContent || '').trim().length } : null;
        })(),
      };
    };
    return {
      cardCount: cards.length,
      groups: Array.from(document.querySelectorAll('#settings-plugins details.plugin-group .plugin-group-title')).map((node) => node.textContent),
      triggers: document.querySelectorAll('#settings-plugins .plugin-card .field-help-trigger').length,
      panels: Array.from(document.querySelectorAll('#settings-plugins .plugin-card .field-help-trigger')).map((trigger) => {
        const panel = document.getElementById(trigger.getAttribute('aria-controls') || '');
        return panel ? { role: panel.getAttribute('role'), hidden: panel.hidden, length: (panel.textContent || '').trim().length } : null;
      }),
      statusCount: document.querySelectorAll('#settings-plugins .plugin-status').length,
      pathInputs: document.querySelectorAll('#settings-plugins input[name^="formatter_path_"]').length,
      configStateBadges: document.querySelectorAll('#settings-plugins .plugin-config-state').length,
      coreInputs: document.querySelectorAll('#settings-plugins input[name^="plugin:core-"]').length,
      coreLocked: Array.from(document.querySelectorAll('#settings-plugins .plugin-card.is-core')).every((card) => card.querySelector('.plugin-locked')?.textContent.includes('始终启用')),
      ids: ${JSON.stringify(ids)}.reduce((out, id) => { out[id] = info(id); return out; }, {}),
      diagnostics: document.querySelector('.plugin-diagnostics')?.textContent || '',
      pluginDir: document.getElementById('settings-plugins')?.textContent || '',
    };
  })()`;
}

export const features = [
  {
    id: 'PLG-01',
    title: '插件宿主组合、依赖、Effect 回滚与状态机',
    browser: false,
    async run(t, ctx) {
      const tmp = await tempDir('mirador-plg01-');
      const configDir = join(tmp, 'config');
      const bin = join(tmp, 'bin');
      const plugins = join(configDir, 'plugins');
      await makeDir(bin);
      await writeExecutable(
        join(bin, 'rustfmt'),
        "#!/bin/sh\n/bin/cat >/dev/null\nprintf '\\n\\n'\nprintf 'RUSTFMT:%s' \"$*\"",
      );
      await writeExecutable(join(bin, 'goodfmt'), "#!/bin/sh\n/bin/cat");
      await writeManifest(plugins, 'good.toml', {
        id: 'good', name: 'Good Formatter', description: '外部测试格式化器',
        extensions: ['good'], command: 'goodfmt',
      });
      await writeManifest(plugins, 'missing.toml', {
        id: 'miss', name: 'Missing Tool', extensions: ['miss'], command: 'definitely-missing-xyz',
      });
      await writeText(join(plugins, 'broken.toml'), 'not = [valid');
      await writeManifest(plugins, 'badver.toml', {
        id: 'badver', extensions: ['bv'], command: 'goodfmt', apiVersion: 9,
      });
      const env = { PATH: bin };
      const root = ctx.fixtureRoot;

      // Default composition: built-ins + PATH system tool + manifests.
      await withServer(
        { root, configDir, env, noSettings: true, unitName: 'default-unit' },
        async (server) => {
          const source = await fetchText(`${server.url}/demo.rs`);
          t.includes('default composition exposes system rustfmt provider', source.text, 'data-format-provider="system-rustfmt"');
          t.includes('default composition keeps prettier for json', (await fetchText(`${server.url}/data.json`)).text, 'data-format-provider="prettier-json"');
          const formatted = await postFormat(server, {
            provider: 'system-rustfmt', filename: 'demo.rs', content: 'fn main(){}',
          });
          t.eq('system tool effective path is executed', formatted.status, 200);
          t.eq('resolved rustfmt script receives the format request', formatted.text, '\n\nRUSTFMT:--emit stdout --edition 2024');
          const good = await postFormat(server, {
            provider: 'plugin-good', filename: 'demo.good', content: 'demo.good',
          });
          t.eq('manifest provider executes', good.status, 200);
          t.eq('manifest command output returned', good.text, 'demo.good');
          const missing = await postFormat(server, {
            provider: 'plugin-miss', filename: 'x.miss', content: 'x',
          });
          t.eq('unavailable manifest is not registered as provider', missing.status, 400);
          t.includes('unknown provider error is product copy', missing.text, '找不到对应的格式化器');
        },
      );

      // Disabled/Blocked/Unavailable states + diagnostics through the real host.
      await writeUnitSettings(configDir, 'plg01', [
        ['core-fs', false],
        ['ext-markdown', false],
        ['ext-html', false],
        ['ext-source', false],
        ['format-system-rustfmt', false],
      ]);
      await withServer(
        { root, configDir, env, unitName: 'plg01' },
        async (server) => {
          const dir = await fetchText(`${server.url}/`);
          t.eq('core plugin cannot be disabled', dir.status, 200);
          t.includes('directory stays browsable with core-fs false', dir.text, 'data.json');

          const markdown = await fetchRaw(`${server.url}/demo.md`);
          t.eq('disabled markdown status', markdown.status, 200);
          t.includes('disabled markdown raw mime', markdown.headers.get('content-type') || '', 'text/markdown');
          t.includes('disabled markdown returns raw bytes', markdown.body, 'hello **world**');
          t.excludes('disabled markdown is not rendered', markdown.body, 'markdown-body');

          const html = await fetchRaw(`${server.url}/note.html`);
          t.eq('disabled html status', html.status, 200);
          t.includes('disabled html becomes attachment', html.headers.get('content-disposition') || '', 'attachment');
          t.includes('disabled html keeps text/html mime', html.headers.get('content-type') || '', 'text/html');

          const rs = await fetchRaw(`${server.url}/demo.rs`);
          t.includes('disabled source falls back to inert plain text', rs.headers.get('content-type') || '', 'text/plain');
          t.includes('disabled source still streams file bytes', rs.body, 'fn main');

          const settings = await fetchSettingsHtml(server);
          t.eq('settings page loads', settings.status, 200);
          const htmlText = settings.html;
          t.includes('core false records diagnostic', htmlText, '核心插件 core-fs 不可关闭，已忽略配置');
          t.includes('export plugin blocked by missing markdown/html', htmlText, '缺少依赖: ext.markdown, ext.html');
          t.includes('highlight plugin blocked by missing source', htmlText, '缺少依赖: ext.source');
          t.includes('disabled plugin reason is shown', htmlText, '插件配置中已关闭');
          t.includes('disabled status chip is shown', htmlText, '已禁用');
          t.includes('blocked status chip is shown', htmlText, '缺少依赖');
          t.includes('unavailable manifest reason is shown', htmlText, '找不到插件命令: definitely-missing-xyz');
          t.includes('unavailable status chip is shown', htmlText, '不可用');
          t.includes('broken manifest diagnostic is shown', htmlText, '解析失败');
          t.includes('unsupported api version diagnostic is shown', htmlText, 'api_version=9 不受支持（当前 1）');
          t.includes('manifest card is still listed', htmlText, 'Good Formatter');
          t.includes('core cards are locked always-on', htmlText, '始终启用');
          t.includes('plugin directory is shown', htmlText, '插件目录');
          t.includes('plugin directory includes config plugins', htmlText, configDir);
          const rustCard = htmlText.slice(
            htmlText.indexOf('data-plugin-id="format-system-rustfmt"'),
            htmlText.indexOf('data-plugin-id="format-system-rustfmt"') + 2200,
          );
          t.includes('disabled system tool card has a switch but no failure alert', rustCard, 'plugin-toggle');
          t.excludes('disabled system tool card is not marked unavailable', rustCard, 'fmt-card-alert');
          t.includes('disabled system tool record is listed as disabled', htmlText, '插件配置中已关闭');
        },
      );
    },
  },
  {
    id: 'PLG-02',
    title: '内置插件贡献、禁用回退与页面联动',
    browser: false,
    async run(t, ctx) {
      const tmp = await tempDir('mirador-plg02-');
      const bin = join(tmp, 'bin');
      await makeDir(bin);
      const env = { PATH: bin };
      const root = ctx.fixtureRoot;

      // Default: every built-in preview/action/service is live.
      await withServer({ root, env, noSettings: true }, async (server) => {
        const md = await fetchText(`${server.url}/demo.md`);
        t.includes('markdown renders document body', md.text, 'markdown-body');
        t.includes('markdown renders strong text', md.text, 'hello <strong');
        t.includes('markdown renders strong content', md.text, 'world');
        t.includes('doc page exposes export html action', md.text, 'export-html');
        t.includes('doc page exposes export png action', md.text, 'export-png');
        t.includes('doc page exposes export pdf action', md.text, 'export-pdf');
        t.eq('export special query renders page', (await fetchText(`${server.url}/demo.md?__mirador=export`)).status, 200);

        const rs = await fetchText(`${server.url}/demo.rs`);
        t.includes('source page wraps source', rs.text, 'source-wrap');
        t.includes('source page loads highlight asset', rs.text, '/_assets/highlight.js');
        t.includes('source page adds language class', rs.text, 'language-rust');
        t.excludes('source page without provider has no format button', rs.text, 'id="format-toggle"');

        const dir = await fetchText(`${server.url}/`);
        t.includes('directory marks media rows', dir.text, 'data-media="image"');
        t.includes('directory exposes html source entry', dir.text, '?raw=1');
        t.includes('directory lists archive file', dir.text, 'sample.zip');

        const search = await fetchText(`${server.url}/search?__mirador=search&q=formatter`);
        t.eq('content search status', search.status, 200);
        t.includes('content search finds plain.txt body', search.text, 'plain.txt');

        const archive = await fetchText(`${server.url}/sample.zip/`);
        t.eq('archive preview opens virtual directory', archive.status, 200);
        t.includes('archive preview lists docs directory', archive.text, 'docs');

        const mainHtml = await fetchRaw(`${server.url}/note.html`);
        t.eq('html is served top-level on the main origin', mainHtml.status, 200);
        t.includes('html mime', mainHtml.headers.get('content-type') || '', 'text/html');
        t.includes('html raw body', mainHtml.body, 'HTML fixture');
        t.excludes('html is not the source page', mainHtml.body, 'source-wrap');
        const rawPage = await fetchText(`${server.url}/note.html?raw=1`);
        t.includes('raw=1 is the source page', rawPage.text, 'source-wrap');
        t.includes('raw=1 source page has preview action', rawPage.text, 'preview');
      });

      // All previews/actions/services disabled: core browsing remains.
      const allOff = join(tmp, 'all-off');
      await writeUnitSettings(allOff, 'alloff', [
        ['ext-markdown', false],
        ['ext-source', false],
        ['ext-html', false],
        ['ext-media', false],
        ['ext-archive', false],
        ['ext-search-content', false],
        ['ext-export', false],
      ]);
      await withServer(
        { root, configDir: allOff, env, unitName: 'alloff', noSettings: true },
        async (server) => {
          const md = await fetchRaw(`${server.url}/demo.md`);
          t.includes('disabled markdown returns raw mime', md.headers.get('content-type') || '', 'text/markdown');
          t.includes('disabled markdown raw bytes', md.body, 'hello **world**');
          t.excludes('disabled markdown not rendered', md.body, 'markdown-body');
          t.eq('disabled export rejects export query', (await fetchText(`${server.url}/demo.md?__mirador=export`)).status, 404);
          t.eq('disabled export rejects offline query', (await fetchText(`${server.url}/demo.md?__mirador=offline`)).status, 404);

          const contentSearch = await fetchText(`${server.url}/search?__mirador=search&q=formatter`);
          t.eq('filename-only search status', contentSearch.status, 200);
          t.excludes('disabled content search hides body matches', contentSearch.text, 'plain.txt');
          t.includes('filename-only search says so', contentSearch.text, 'placeholder="搜索文件名"');
          const filenameSearch = await fetchText(`${server.url}/search?__mirador=search&q=plain`);
          t.includes('filename search still works', filenameSearch.text, 'plain.txt');

          const rs = await fetchRaw(`${server.url}/demo.rs`);
          t.includes('disabled source falls back to text/plain', rs.headers.get('content-type') || '', 'text/plain');
          t.includes('disabled source raw body readable', rs.body, 'fn main');
          t.excludes('disabled source is not a source page', rs.body, 'source-wrap');

          for (const [name, mime] of [['note.html', 'text/html'], ['note.xhtml', 'application/xhtml+xml']]) {
            const res = await fetchRaw(`${server.url}/${name}`);
            t.eq(`disabled html ${name} status`, res.status, 200);
            t.includes(`disabled html ${name} mime`, res.headers.get('content-type') || '', mime);
            t.includes(`disabled html ${name} attachment`, res.headers.get('content-disposition') || '', 'attachment');
            t.includes(`disabled html ${name} raw body`, res.body, 'fixture');
            const raw = await fetchRaw(`${server.url}/${name}?raw=1`);
            t.includes(`disabled source ${name}?raw=1 is inert text/plain`, raw.headers.get('content-type') || '', 'text/plain');
            t.excludes(`disabled source ${name}?raw=1 is not html`, raw.headers.get('content-type') || '', 'text/html');
            t.includes(`disabled source ${name}?raw=1 body readable`, raw.body, 'fixture');
          }

          const dir = await fetchText(`${server.url}/`);
          t.excludes('disabled media removes directory marker', dir.text, 'data-media="image"');
          t.excludes('disabled source removes html source entry', dir.text, '?raw=1');
          t.eq('disabled archive hides virtual directory', (await fetchText(`${server.url}/sample.zip/`)).status, 404);
        },
      );

      // Only ext-html disabled: attachment fallback, source still available.
      const htmlOff = join(tmp, 'html-off');
      await writeUnitSettings(htmlOff, 'htmloff', [['ext-html', false]]);
      await withServer(
        { root, configDir: htmlOff, env, unitName: 'htmloff', noSettings: true },
        async (server) => {
          const html = await fetchRaw(`${server.url}/note.html`);
          t.includes('html-only-off attachment', html.headers.get('content-disposition') || '', 'attachment');
          t.includes('html-only-off mime', html.headers.get('content-type') || '', 'text/html');
          const xhtml = await fetchRaw(`${server.url}/note.xhtml`);
          t.includes('xhtml-only-off mime', xhtml.headers.get('content-type') || '', 'application/xhtml+xml');
          t.includes('xhtml-only-off attachment', xhtml.headers.get('content-disposition') || '', 'attachment');
          // Known boundary: !html_enabled is checked before the raw=1 source
          // branch, so ?raw=1 is an attachment too even though ext-source is on.
          const raw = await fetchRaw(`${server.url}/note.html?raw=1`);
          t.eq('html-off raw=1 status', raw.status, 200);
          t.includes('html-off raw=1 stays an attachment', raw.headers.get('content-disposition') || '', 'attachment');
          t.includes('html-off raw=1 raw bytes readable', raw.body, 'HTML fixture');
          t.excludes('html-off raw=1 is not a source page', raw.body, 'source-wrap');
          t.includes('html-off directory still advertises raw=1', (await fetchText(`${server.url}/`)).text, '?raw=1');
        },
      );

      // Highlight disabled: code readable, no highlight asset/language class.
      const noHighlight = join(tmp, 'no-highlight');
      await writeUnitSettings(noHighlight, 'nohl', [['ext-highlight', false]]);
      await withServer(
        { root, configDir: noHighlight, env, unitName: 'nohl', noSettings: true },
        async (server) => {
          const rs = await fetchText(`${server.url}/demo.rs`);
          t.includes('highlight-off keeps source page', rs.text, 'source-wrap');
          t.includes('highlight-off keeps source readable', rs.text, 'println!');
          t.excludes('highlight-off omits highlight script', rs.text, '/_assets/highlight.js');
          t.excludes('highlight-off omits language class', rs.text, 'language-rust');
        },
      );

      // Markdown preview disabled exposes raw markdown inline. Known boundary:
      // source access is ungated for ?raw=1 and the MIME is text/markdown, so
      // no HTML/script execution is introduced.
      const markdownOff = join(tmp, 'md-off');
      await writeUnitSettings(markdownOff, 'mdoff', [['ext-markdown', false]]);
      await withServer(
        {
          root,
          configDir: markdownOff,
          env,
          unitName: 'mdoff',
          noSettings: true,
        },
        async (server) => {
          const res = await fetchRaw(`${server.url}/demo.md`);
          t.eq('markdown-off status', res.status, 200);
          t.includes('markdown-off is raw markdown', res.headers.get('content-type') || '', 'text/markdown');
          t.includes('markdown-off raw bytes', res.body, 'hello **world**');
          t.excludes('markdown-off is not rendered', res.body, 'markdown-body');
          t.excludes('markdown-off has no token interstitial', res.body, 'open=');
        },
      );

    },
  },
  {
    id: 'PLG-03',
    title: '系统工具探测、外部 manifest 与插件目录',
    browser: false,
    async run(t, ctx) {
      const tmp = await tempDir('mirador-plg03-');
      const configDir = join(tmp, 'config');
      const bin = join(tmp, 'bin');
      const plugins = join(configDir, 'plugins');
      const root = ctx.fixtureRoot;
      await makeDir(bin);
      await writeExecutable(join(bin, 'biome'), "#!/bin/sh\nprintf 'BIOME-OK:'; /bin/cat");
      await writeExecutable(join(bin, 'rustfmt'), "#!/bin/sh\nprintf 'PATH-RUSTFMT:'; /bin/cat");
      const customRustfmt = await writeExecutable(
        join(configDir, 'custom', 'rustfmt-custom'),
        "#!/bin/sh\nprintf 'CUSTOM-RUSTFMT:'; /bin/cat",
      );
      await writeText(
        join(configDir, 'plugins.toml'),
        `[formatter_paths]\nrustfmt = ${JSON.stringify(customRustfmt)}\n`,
      );

      await writeExecutable(
        join(plugins, 'bin', 'relfmt'),
        "#!/bin/sh\nprintf 'REL:%s:' \"$1\"; /bin/cat",
      );
      await writeExecutable(join(plugins, 'bin', 'upper'), "#!/bin/sh\nprintf 'UPPER:'; /bin/cat");
      await writeExecutable(
        join(plugins, 'bin', 'namefmt'),
        "#!/bin/sh\nprintf 'NAME:%s:' \"$1\"; /bin/cat",
      );
      await writeExecutable(
        join(plugins, 'bin', 'slow'),
        "#!/bin/sh\n/bin/cat >/dev/null\n/bin/sleep 2\nprintf 'late'",
      );
      await writeManifest(plugins, 'relfmt.toml', {
        id: 'relfmt', name: 'Relative Formatter', extensions: ['fake'],
        command: 'bin/relfmt', args: ['{filename}'],
      });
      await writeManifest(plugins, 'UP.TOML', {
        id: 'upper', name: 'Upper Manifest', extensions: ['rel'], command: 'bin/upper',
      });
      await writeManifest(plugins, 'zdup.toml', {
        id: 'relfmt', name: 'Duplicate', extensions: ['dup'], command: 'bin/relfmt',
      });
      await writeManifest(plugins, 'namefmt.toml', {
        id: 'namefmt', name: 'Name Formatter', extensions: ['name'],
        command: 'bin/namefmt', args: ['{filename}'],
      });
      await writeManifest(plugins, 'missing.toml', {
        id: 'miss', name: 'Missing Tool', extensions: ['miss'], command: 'no-such-tool-xyz',
      });
      await writeManifest(plugins, 'slow.toml', {
        id: 'slow', name: 'Slow Tool', extensions: ['slow'], command: 'bin/slow', timeoutMs: 10,
      });
      await writeText(join(plugins, 'broken.toml'), 'not = [valid');
      await writeManifest(plugins, 'badver.toml', {
        id: 'badver', extensions: ['bv'], command: 'bin/upper', apiVersion: 2,
      });
      // Only PATH tools plus the configured rustfmt are present; shfmt etc. are missing.
      const env = { PATH: bin };

      await withServer({ root, configDir, env, unitName: 'plg03' }, async (server) => {
        const rs = await fetchText(`${server.url}/demo.rs`);
        t.includes('configured server still exposes rustfmt provider', rs.text, 'data-format-provider="system-rustfmt"');
        const custom = await postFormat(server, {
          provider: 'system-rustfmt', filename: 'demo.rs', content: 'fn main(){}',
        });
        t.eq('configured path priority executes custom rustfmt', custom.status, 200);
        t.eq('configured absolute path outranks PATH tool', custom.text, 'CUSTOM-RUSTFMT:fn main(){}');

        const biome = await postFormat(server, {
          provider: 'system-biome-json', filename: 'data.json', content: '{}',
        });
        t.eq('PATH probed biome executes', biome.status, 200);
        t.eq('PATH probed biome output', biome.text, 'BIOME-OK:{}');

        const fake = await fetchText(`${server.url}/demo.fake`);
        t.includes('manifest relative command exposes provider', fake.text, 'data-format-provider="plugin-relfmt"');
        const rel = await postFormat(server, {
          provider: 'plugin-relfmt', filename: 'demo.fake', content: 'body',
        });
        t.eq('manifest relative command executes', rel.status, 200);
        t.eq('relative command runs from plugin dir and gets basename', rel.text, 'REL:demo.fake:body');

        const upper = await fetchText(`${server.url}/demo.rel`);
        t.includes('uppercase .TOML manifest is loaded', upper.text, 'data-format-provider="plugin-upper"');
        const name = await postFormat(server, {
          provider: 'plugin-namefmt', filename: 'nested/demo.name', content: 'x',
        });
        t.eq('{filename} is replaced with basename only', name.text, 'NAME:demo.name:x');

        const slow = await postFormat(server, {
          provider: 'plugin-slow', filename: 'x.slow', content: 'x',
        });
        t.eq('manifest timeout is enforced', slow.status, 422);
        t.eq('timeout failure kind', slow.json?.kind, 'timeout');
        t.includes('timeout message carries clamped duration', slow.json?.message || '', '格式化超时（100 ms）');

        const missing = await postFormat(server, {
          provider: 'plugin-miss', filename: 'x.miss', content: 'x',
        });
        t.eq('missing manifest command does not register provider', missing.status, 400);

        const settings = await fetchSettingsHtml(server);
        const html = settings.html;
        t.includes('settings lists system biome card', html, 'data-plugin-id="format-system-biome"');
        t.includes('settings lists upper manifest card', html, 'Upper Manifest');
        t.includes('settings lists relative manifest card', html, 'Relative Formatter');
        t.includes('settings lists plugin directory', html, configDir);
        t.includes('broken manifest diagnostic', html, '解析失败');
        t.includes('api version diagnostic', html, 'api_version=2 不受支持（当前 1）');
        t.includes('duplicate id diagnostic', html, '插件 id 重复，已忽略 relfmt');
        t.includes('missing manifest command diagnostic', html, '找不到插件命令: no-such-tool-xyz');
        t.includes('missing PATH tool card alert', html, '找不到可执行文件');
        t.includes('missing tool reason names command', html, '系统无法找到 shfmt');
        t.includes('manifest sorted order puts uppercase file first', html.indexOf('data-plugin-id="plugin.upper"') < html.indexOf('data-plugin-id="plugin.relfmt"'), true);
        const rustCard = html.slice(
          html.indexOf('data-plugin-id="format-system-rustfmt"'),
          html.indexOf('data-plugin-id="format-system-rustfmt"') + 1800,
        );
        t.excludes('present system tool card has no alert', rustCard, 'fmt-card-alert');
        t.includes('configured tool card is enabled', rustCard, 'plugin-toggle');
      });

      // Missing configured path falls back to the PATH probe.
      const fallbackConfig = join(tmp, 'fallback-config');
      await writeText(
        join(fallbackConfig, 'plugins.toml'),
        '[formatter_paths]\nrustfmt = "/definitely/missing/rustfmt"\n',
      );
      await withServer(
        { root, configDir: fallbackConfig, env, unitName: 'plg03fb' },
        async (server) => {
          const fallback = await postFormat(server, {
            provider: 'system-rustfmt', filename: 'demo.rs', content: 'fn main(){}',
          });
          t.eq('missing configured path falls back to PATH probe', fallback.status, 200);
          t.eq('PATH rustfmt executes after configured path miss', fallback.text, 'PATH-RUSTFMT:fn main(){}');
        },
      );

      // Missing tools and absent PATH: rustfmt unavailable, simple marker still on PATH.
      const emptyConfig = join(tmp, 'empty-config');
      const emptyBin = join(tmp, 'empty-bin');
      await makeDir(emptyBin);
      await makeDir(emptyConfig);
      await withServer(
        { root, configDir: emptyConfig, env: { PATH: emptyBin }, unitName: 'plg03empty', noSettings: true },
        async (server) => {
          const rs = await fetchText(`${server.url}/demo.rs`);
          t.excludes('no PATH rustfmt means no format button', rs.text, 'id="format-toggle"');
          t.excludes('missing tool leaves no format provider attrs', rs.text, 'data-format-provider="system-rustfmt"');
          const json = await fetchText(`${server.url}/data.json`);
          t.includes('builtin prettier still works without system tools', json.text, 'data-format-provider="prettier-json"');
        },
      );
    },
  },
  {
    id: 'PLG-04',
    title: '插件开关、作用域、设置页卡片与诊断',
    browser: true,
    async run(t, ctx) {
      const tmp = await tempDir('mirador-plg04-');
      const root = ctx.fixtureRoot;
      const configDir = join(tmp, 'config');
      const bin = join(tmp, 'bin');
      const plugins = join(configDir, 'plugins');
      await makeDir(bin);
      await writeExecutable(join(bin, 'rustfmt'), "#!/bin/sh\nprintf '\\n'; /bin/cat");
      await writeExecutable(join(bin, 'goodfmt'), "#!/bin/sh\n/bin/cat");
      await writeManifest(plugins, 'good.toml', {
        id: 'good', name: 'Good Formatter', extensions: ['good'], command: 'goodfmt',
      });
      await writeText(join(plugins, 'broken.toml'), 'not = [valid');
      // Global [plugins] is retained in the shared file but must not affect
      // run-unit composition (documented current behavior).
      await writeText(join(configDir, 'plugins.toml'), '[plugins]\next-media = false\n');
      const env = { PATH: bin };
      await writeUnitSettings(configDir, 'unit-a', [
        ['core-fs', false],
        ['format-prettier', false],
        ['ext-markdown', false],
      ]);

      await withServer({ root, configDir, env, unitName: 'unit-b' }, async (b) => {
        await withServer({ root, configDir, env, unitName: 'unit-a' }, async (a) => {
          // A/B isolation: only the unit's own [plugins] applies.
          const dataA = await fetchText(`${a.url}/data.json`);
          t.excludes('unit A disables prettier only in A', dataA.text, 'data-format-provider');
          t.excludes('unit A has no source provider left for json', dataA.text, 'data-format-provider="prettier-json"');
          t.includes('unit A keeps highlight assets', dataA.text, '/_assets/highlight.js');
          const mdA = await fetchRaw(`${a.url}/demo.md`);
          t.includes('unit A markdown falls back to raw', mdA.body, 'hello **world**');
          t.excludes('unit A markdown is not rendered', mdA.body, 'markdown-body');
          const dirA = await fetchText(`${a.url}/`);
          t.includes('unit A keeps independent media plugin', dirA.text, 'data-media="image"');
          t.includes('unit A keeps browsable directory with core-fs ignored', dirA.text, 'data.json');
          const dataB = await fetchText(`${b.url}/data.json`);
          t.includes('unit B keeps prettier enabled', dataB.text, 'data-format-provider="prettier-json"');
          t.includes('unit B keeps highlight enabled', dataB.text, '/_assets/highlight.js');
          const mdB = await fetchText(`${b.url}/demo.md`);
          t.includes('unit B renders markdown', mdB.text, 'markdown-body');
          const dirB = await fetchText(`${b.url}/`);
          t.includes('unit B keeps media despite global [plugins]', dirB.text, 'data-media="image"');

          const settingsB = await fetchSettingsHtml(b);
          t.includes('unit B switch for prettier is checked', settingsB.html, 'name="plugin:format-prettier" checked');
          t.includes('unit B switch for markdown is checked', settingsB.html, 'name="plugin:ext-markdown" checked');
          t.includes('global [plugins] file is retained unchanged', await readTextFile(join(configDir, 'plugins.toml')), 'ext-media = false');

          // Settings page structure, cards, diagnostics and help for unit A.
          await ctx.withPage(async (page) => {
            await page.goto(newSettingsLink(a));
            const ready = await page.waitFor("document.getElementById('settings-page') !== null", 5000);
            t.eq('run-unit settings page opens via one-time link', ready, true);
            const snap = await page.evaluate(
              cardSnapshotScript([
                'format-prettier',
                'ext-markdown',
                'ext-highlight',
                'ext-export',
                'format-system-rustfmt',
                'format-system-shfmt',
                'plugin.good',
                'ext-media',
              ]),
            );
            t.eq('plugin groups render in order', snap.groups, ['核心能力', '内容与预览', '格式化器']);
            t.eq('core plugin cards have no switches', snap.coreInputs, 0);
            t.eq('core cards show the always-on lock', snap.coreLocked, true);
            t.eq('core plugin override diagnostic is shown', snap.diagnostics.includes('核心插件 core-fs 不可关闭'), true);
            t.includes('core plugin override diagnostic mentions config', snap.diagnostics, '已忽略配置');
            t.includes('plugin directory path is listed', snap.pluginDir, configDir);
            t.eq('every plugin card exposes a help trigger', snap.triggers, snap.cardCount);
            t.eq('every help panel is an initially hidden dialog with copy', snap.panels.every((panel) => panel && panel.role === 'dialog' && panel.hidden === true && panel.length > 20), true);
            t.eq('run-unit plugin section omits formatter path inputs', snap.pathInputs, 0);
            t.eq('formatter cards omit stale config-state badges', snap.configStateBadges, 0);
            t.eq('prettier switch is unchecked in unit A', snap.ids['format-prettier'].checked, false);
            t.eq('prettier card help explains handled formats', snap.ids['format-prettier'].helpPanel?.length > 20, true);
            t.includes('markdown card shows disabled status', snap.ids['ext-markdown'].status, '已禁用');
            t.includes('markdown card shows disabled reason', snap.ids['ext-markdown'].reason, '插件配置中已关闭');
            t.includes('highlight card stays active without disabled source', snap.ids['ext-highlight'].text, '语法高亮');
            t.eq('highlight card has no status chip while active', snap.ids['ext-highlight'].status, '');
            t.includes('export card is blocked by markdown dependency', snap.ids['ext-export'].status, '缺少依赖');
            t.includes('export card lists markdown dependency', snap.ids['ext-export'].deps, 'Markdown 渲染');
            t.eq('export card marks the disabled dependency', snap.ids['ext-export'].offDeps >= 1, true);
            t.includes('export dependency help explains blocking', snap.ids['ext-export'].depTip, '依赖插件被关闭或不可用时');
            t.eq('present system tool card has no failure alert', snap.ids['format-system-rustfmt'].alert, '');
            t.includes('missing system tool card shows an alert', snap.ids['format-system-shfmt'].alert, '找不到可执行文件');
            t.includes('missing system tool alert names command', snap.ids['format-system-shfmt'].reason, 'shfmt');
            t.includes('manifest card is listed as active', snap.ids['plugin.good'].text, 'Good Formatter');
            t.includes('broken manifest diagnostic is listed', snap.diagnostics, '解析失败');
            t.eq('healthy manifest card has no alert', snap.ids['plugin.good'].alert, '');
            t.eq('media plugin stays enabled despite global [plugins]', snap.ids['ext-media'].checked, true);
            t.eq('active plugins contribute no status chip', snap.ids['ext-media'].status, '');
          });
        });
      });

      // In-place save keeps running host and card statuses stale until restart.
      const lagDir = join(tmp, 'lag-config');
      const lagBin = join(tmp, 'lag-bin');
      await makeDir(lagBin);
      await withServer({ root, configDir: lagDir, env: { PATH: lagBin }, unitName: 'lagunit' }, async (server) => {
        await ctx.withPage(async (page) => {
          await page.goto(newSettingsLink(server));
          await page.waitFor("document.getElementById('settings-page') !== null", 5000);
          const beforeStatuses = await page.evaluate(
            "document.querySelectorAll('#settings-plugins .plugin-status').length",
          );
          t.eq('toggle prettier off', await toggleInPage(page, 'plugin:format-prettier', false), true);
          t.eq('toggle highlight off', await toggleInPage(page, 'plugin:ext-highlight', false), true);
          await clickSaveAndConfirm(page, 'save');
          const savedToast = await page.waitFor(
            "document.getElementById('mirador-toast')?.textContent === '保存成功'",
            4000,
          );
          t.eq('in-place save reports success', savedToast, true);
          const saved = await readTextFile(server.settingsPath);
          t.includes('in-place save persists prettier switch', saved, 'format-prettier = false');
          t.includes('in-place save persists highlight switch', saved, 'ext-highlight = false');

          // Host and rendered statuses are still the startup ones.
          const mainStill = await fetchText(`${server.url}/data.json`);
          t.includes('main host still has prettier after in-place save', mainStill.text, 'data-format-provider="prettier-json"');
          t.includes('main host still has highlight after in-place save', mainStill.text, '/_assets/highlight.js');
          const afterSave = await page.evaluate(`(() => {
            const card = Array.from(document.querySelectorAll('#settings-plugins .plugin-card')).find((node) => node.querySelector('.plugin-id')?.textContent === 'format-prettier');
            return {
              statuses: document.querySelectorAll('#settings-plugins .plugin-status').length,
              checked: card?.querySelector('input')?.checked,
              status: card?.querySelector('.plugin-status')?.textContent || '',
              reason: card?.querySelector('.plugin-reason')?.textContent || '',
            };
          })()`);
          t.eq('in-place save refreshes the switch state', afterSave.checked, false);
          t.eq('in-place save does not add a disabled status chip', afterSave.status, '');
          t.eq('in-place save keeps previous status count', afterSave.statuses, beforeStatuses);
          t.eq('in-place save shows no disabled reason yet', afterSave.reason, '');

          await page.reload();
          await page.waitFor("document.getElementById('settings-page') !== null", 5000);
          const reloaded = await page.evaluate(`(() => {
            const card = Array.from(document.querySelectorAll('#settings-plugins .plugin-card')).find((node) => node.querySelector('.plugin-id')?.textContent === 'format-prettier');
            return { checked: card?.querySelector('input')?.checked, status: card?.querySelector('.plugin-status')?.textContent || '' };
          })()`);
          t.eq('reloaded settings page keeps the saved switch off', reloaded.checked, false);
          t.eq('reloaded settings page still shows stale active status', reloaded.status, '');

          await page.evaluate("document.querySelector('button[value=\"restart\"]').click()");
          const invalidated = await page.waitFor(
            "location.search === '?__mirador=settings' && document.body.innerText.includes('设置链接已失效')",
            5000,
          );
          t.eq('save-and-restart invalidates the settings link', invalidated, true);
          // Poll for the new process and its applied plugin state instead of
          // assuming the old listener has already exited.
          const restartedServer = await waitUntil(async () => {
            try {
              const records = await readRuntimeRecords(server.configDir);
              // `restart_process` uses exec(), so the pid may stay the same;
              // a new runtime code plus applied plugin state proves the restart.
              const fresh = records.some((record) => record.code !== server.runtimeCode && record.main_port === server.port);
              if (!fresh) return false;
              const res = await fetchText(`${server.url}/data.json`);
              return !res.text.includes('data-format-provider') && !res.text.includes('/_assets/highlight.js');
            } catch {
              return false;
            }
          }, 12000);
          t.eq('restart applies disabled plugins in the new process', restartedServer, true);
          t.eq('server answers after plugin restart', await waitHttp(`${server.url}/`, 9000), true);
          const afterRestart = await page.evaluate(
            "document.querySelectorAll('#settings-page').length",
          );
          t.eq('restart lands on the expired-link page', afterRestart, 0);

          const mainAfter = await fetchText(`${server.url}/data.json`);
          t.excludes('restart applies disabled prettier to source attrs', mainAfter.text, 'data-format-provider');
          t.excludes('restart applies disabled highlight to assets', mainAfter.text, '/_assets/highlight.js');
          t.includes('restart keeps source readable', mainAfter.text, 'mirador');
          await page.goto(newSettingsLink(server));
          await page.waitFor("document.getElementById('settings-page') !== null", 5000);
          const restartedCards = await page.evaluate(`(() => {
            const cards = Array.from(document.querySelectorAll('#settings-plugins .plugin-card'));
            const read = (id) => {
              const card = cards.find((node) => node.querySelector('.plugin-id')?.textContent === id);
              return {
                checked: card?.querySelector('input')?.checked ?? null,
                status: card?.querySelector('.plugin-status')?.textContent || '',
                reason: card?.querySelector('.plugin-reason')?.textContent || '',
                alert: card?.querySelector('.fmt-card-alert')?.textContent || '',
              };
            };
            return { prettier: read('format-prettier'), highlight: read('ext-highlight'), statuses: document.querySelectorAll('#settings-plugins .plugin-status').length };
          })()`);
          t.eq('restarted settings page shows prettier switch off', restartedCards.prettier.checked, false);
          t.eq('formatter cards omit a disabled status chip', restartedCards.prettier.status, '');
          t.eq('disabled formatter card has no failure alert', restartedCards.prettier.alert, '');
          t.includes('restarted settings page shows highlight disabled status', restartedCards.highlight.status, '已禁用');
          t.includes('restarted settings page shows highlight disabled reason', restartedCards.highlight.reason, '插件配置中已关闭');
          t.eq('restarted settings page adds disabled status chips', restartedCards.statuses > beforeStatuses, true);
        });
      });

      // Settings process vs main process PATH mismatch.
      const pathDir = join(tmp, 'path-config');
      const pathBin = join(tmp, 'path-bin');
      const emptyBin = join(tmp, 'empty-bin');
      await makeDir(pathBin);
      await makeDir(emptyBin);
      await writeExecutable(join(pathBin, 'rustfmt'), "#!/bin/sh\n/bin/cat");
      await writeExecutable(join(pathBin, 'biome'), "#!/bin/sh\n/bin/cat");
      await withServer(
        { root, configDir: pathDir, env: { PATH: pathBin }, unitName: 'pathdiff' },
        async (server) => {
          const main = await fetchText(`${server.url}/demo.rs`);
          t.includes('main process sees PATH rustfmt', main.text, 'data-format-provider="system-rustfmt"');
          t.includes('main process shows format button', main.text, 'id="format-toggle"');
          const samePath = await fetchSettingsHtml(server);
          t.excludes('same PATH settings process sees rustfmt active', samePath.html, '找不到可执行文件: rustfmt');
          const other = await issueSettingsLink(server, { PATH: emptyBin });
          const clean = `${new URL(other.link).origin}/settings?__mirador=settings`;
          const otherPage = await fetchText(clean, { headers: { cookie: other.cookie } });
          t.eq('settings page with different PATH loads', otherPage.status, 200);
          t.includes('settings process reports rustfmt missing', otherPage.text, '系统无法找到 rustfmt');
          t.includes('settings process reports biome missing', otherPage.text, '系统无法找到 biome');
          const rustCard = otherPage.text.slice(
            otherPage.text.indexOf('data-plugin-id="format-system-rustfmt"'),
            otherPage.text.indexOf('data-plugin-id="format-system-rustfmt"') + 2200,
          );
          t.includes('rustfmt card alert appears only under differing PATH', rustCard, 'fmt-card-alert');
          t.includes('rustfmt card alert text is product copy', rustCard, '找不到可执行文件');
        },
      );
    },
  },
];
