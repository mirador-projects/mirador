import { join } from 'node:path';
import { fetchText, newSettingsLink, readRuntimeRecords, waitHttp, withServer } from '../../support/harness.mjs';
import {
  fetchSettingsHtml,
  issueSettingsLink,
  makeDir,
  postFormat,
  readTextFile,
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

const islandsOf = (html) => ((/data-islands="([^"]*)"/.exec(html) || [])[1] || '').split(/\s+/).filter(Boolean);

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
      coreCards: document.querySelectorAll('#settings-plugins .plugin-card.is-core').length,
      extCards: document.querySelectorAll('#settings-plugins [data-plugin-id^="ext-"]').length,
      depChips: document.querySelectorAll('#settings-plugins .plugin-deps').length,
      depProblems: document.querySelectorAll('#settings-plugins .plugin-dep.is-off, #settings-plugins .plugin-dep.is-missing').length,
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
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg01-work'));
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

      // Core overrides are ignored with a diagnostic; disabled formatters only
      // remove formatter providers while every built-in feature stays on.
      await writeUnitSettings(configDir, 'plg01', [
        ['core-fs', false],
        ['format-prettier', false],
        ['format-system-rustfmt', false],
      ]);
      await withServer(
        { root, configDir, env, unitName: 'plg01' },
        async (server) => {
          const dir = await fetchText(`${server.url}/`);
          t.eq('core override still serves the directory', dir.status, 200);
          t.includes('directory stays browsable with core-fs false', dir.text, 'data.json');
          t.includes('directory keeps built-in html source entries with core-fs false', dir.text, '?raw=1');

          const markdown = await fetchText(`${server.url}/demo.md`);
          t.eq('built-in markdown stays rendered with core-fs false', markdown.status, 200);
          t.includes('built-in markdown renders body', markdown.text, 'markdown-body');
          t.includes('built-in markdown renders strong text', markdown.text, 'hello <strong');
          t.includes('built-in export actions stay available', markdown.text, 'export-html');

          const html = await fetchRaw(`${server.url}/note.html`);
          t.eq('built-in html stays a top-level same-origin document', [html.status, html.headers.get('content-type')], [200, 'text/html']);
          t.includes('built-in html keeps its raw body', html.body, 'HTML fixture');
          t.excludes('built-in html is not turned into an attachment', html.headers.get('content-disposition') || '', 'attachment');
          const htmlSource = await fetchText(`${server.url}/note.html?raw=1`);
          t.includes('built-in html source page stays available', htmlSource.text, 'source-wrap');

          const rs = await fetchText(`${server.url}/demo.rs`);
          t.eq('disabled system rustfmt removes its format provider', rs.text.includes('data-format-provider="system-rustfmt"'), false);
          t.eq('built-in source page stays on', rs.text.includes('source-wrap'), true);
          t.includes('built-in highlight assets stay on', rs.text, '/_assets/highlight.js');
          t.includes('built-in language class stays on', rs.text, 'language-rust');
          t.excludes('formatters disabled leaves no format button', rs.text, 'id="format-toggle"');

          const json = await fetchText(`${server.url}/data.json`);
          t.excludes('disabled prettier removes its provider for json', json.text, 'data-format-provider="prettier-json"');

          const good = await postFormat(server, {
            provider: 'plugin-good', filename: 'demo.good', content: 'still-good',
          });
          t.eq('manifest formatter stays active when the core-fs override is ignored', [good.status, good.text], [200, 'still-good']);

          const settings = await fetchSettingsHtml(server);
          t.eq('settings page loads', settings.status, 200);
          const htmlText = settings.html;
          t.includes('core false records diagnostic', htmlText, '核心插件 core-fs 不可关闭，已忽略配置');
          t.includes('unavailable manifest reason is shown', htmlText, '找不到插件命令: definitely-missing-xyz');
          t.includes('unavailable status label is shown', htmlText, '不可用');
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
          t.includes('disabled system tool card has a switch', rustCard, 'plugin-toggle');
          t.excludes('disabled system tool card is not marked unavailable', rustCard, 'fmt-card-alert');
          t.excludes('disabled system tool switch is not checked', rustCard, ' checked');
          const prettierCard = htmlText.slice(
            htmlText.indexOf('data-plugin-id="format-prettier"'),
            htmlText.indexOf('data-plugin-id="format-prettier"') + 2200,
          );
          t.excludes('disabled prettier card has no failure alert', prettierCard, 'fmt-card-alert');
        },
      );
    },
  },
  {
    id: 'PLG-02',
    title: '核心能力与格式化器贡献、禁用回退',
    browser: false,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg02-work'));
      const bin = join(tmp, 'bin');
      await makeDir(bin);
      const env = { PATH: bin };
      const root = ctx.fixtureRoot;

      // Default: built-in content/UI features are live.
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

      // Only formatter switches are off: built-in previews, actions, media,
      // archive and HTML behavior stay on and keep their fixed island manifests.
      const fmtOff = join(tmp, 'fmt-off');
      await writeUnitSettings(fmtOff, 'fmtoff', [
        ['format-prettier', false],
        ['format-prettier-java', false],
      ]);
      await withServer(
        { root, configDir: fmtOff, env, unitName: 'fmtoff', noSettings: true },
        async (server) => {
          const md = await fetchText(`${server.url}/demo.md`);
          t.eq('markdown stays rendered with formatters off', md.status, 200);
          t.includes('markdown body stays rendered', md.text, 'markdown-body');
          t.includes('markdown strong text stays rendered', md.text, 'hello <strong');
          t.includes('export html action stays available', md.text, 'export-html');
          t.includes('export png action stays available', md.text, 'export-png');
          t.eq('export query stays available', (await fetchText(`${server.url}/demo.md?__mirador=export`)).status, 200);
          t.eq('offline prepare stays available', (await fetchText(`${server.url}/demo.md?__mirador=offline&prepare=1`)).status, 200);
          const mdIslands = islandsOf(md.text);
          t.eq('markdown islands stay complete with formatters off and exclude source/media',
            [['filetools', 'toc', 'code', 'linetarget', 'export'].every((name) => mdIslands.includes(name)),
              ['source', 'minimap', 'media'].every((name) => !mdIslands.includes(name))],
            [true, true]);

          const rs = await fetchText(`${server.url}/demo.rs`);
          t.includes('source page wraps source with formatters off', rs.text, 'source-wrap');
          t.includes('source page loads highlight asset with formatters off', rs.text, '/_assets/highlight.js');
          t.includes('source page adds language class with formatters off', rs.text, 'language-rust');
          t.excludes('source page has no formatter provider when formatters are off', rs.text, 'data-format-provider=');
          const rsIslands = islandsOf(rs.text);
          t.eq('source islands stay source/minimap with formatters off and exclude TOC/media',
            [['filetools', 'source', 'minimap'].every((name) => rsIslands.includes(name)),
              ['toc', 'code', 'linetarget', 'export', 'media'].every((name) => !rsIslands.includes(name))],
            [true, true]);

          const json = await fetchRaw(`${server.url}/data.json`);
          t.eq('disabled prettier removes the json formatter provider', json.body.includes('data-format-provider'), false);

          for (const [name, mime] of [['note.html', 'text/html'], ['note.xhtml', 'application/xhtml+xml']]) {
            const res = await fetchRaw(`${server.url}/${name}`);
            t.eq(`built-in html ${name} stays top-level with formatters off`, res.status, 200);
            t.includes(`built-in html ${name} keeps its MIME`, res.headers.get('content-type') || '', mime);
            t.excludes(`built-in html ${name} is not an attachment`, res.headers.get('content-disposition') || '', 'attachment');
            t.includes(`built-in html ${name} keeps raw bytes`, res.body, 'fixture');
            t.excludes(`built-in html ${name} is not a source page`, res.body, 'source-wrap');
            const raw = await fetchText(`${server.url}/${name}?raw=1`);
            t.includes(`built-in source ${name}?raw=1 stays a source page`, raw.text, 'source-wrap');
            t.includes(`built-in source ${name}?raw=1 has a preview action`, raw.text, 'preview');
          }

          const dir = await fetchText(`${server.url}/`);
          t.includes('directory keeps media rows with formatters off', dir.text, 'data-media="image"');
          t.includes('directory keeps html source entries with formatters off', dir.text, '?raw=1');
          t.includes('directory keeps archive files with formatters off', dir.text, 'sample.zip');
          const dirIslands = islandsOf(dir.text);
          t.eq('directory islands stay dirrows/dirzip with formatters off and exclude TOC/source/media',
            [['dirrows', 'dirzip'].every((name) => dirIslands.includes(name)),
              ['toc', 'filetools', 'source', 'minimap', 'media'].every((name) => !dirIslands.includes(name))],
            [true, true]);

          const archive = await fetchText(`${server.url}/sample.zip/`);
          t.eq('archive preview stays available with formatters off', archive.status, 200);
          t.includes('archive preview lists docs directory', archive.text, 'docs');
          t.includes('archive preview lists nested archive', archive.text, 'inner.zip');
        },
      );
    },
  },
  {
    id: 'PLG-03',
    title: '系统工具探测、外部 manifest 与插件目录',
    browser: false,
    async run(t, ctx) {
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg03-work'));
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
        id: 'relfmt', name: 'Relative Formatter', extensions: ['toml'],
        command: 'bin/relfmt', args: ['{filename}'],
      });
      await writeManifest(plugins, 'UP.TOML', {
        id: 'upper', name: 'Upper Manifest', extensions: ['lua'], command: 'bin/upper',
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

        // Manifest extensions must map to a known family to be exposed on the
        // source page; `toml` and `lua` have no builtin/system provider here.
        const fake = await fetchText(`${server.url}/demo.toml`);
        t.includes('manifest relative command exposes provider', fake.text, 'data-format-provider="plugin-relfmt"');
        t.includes('manifest relative command exposes toml family', fake.text, 'data-format-family="toml"');
        const rel = await postFormat(server, {
          provider: 'plugin-relfmt', filename: 'demo.toml', content: 'body',
        });
        t.eq('manifest relative command executes', rel.status, 200);
        t.eq('relative command runs from plugin dir and gets basename', rel.text, 'REL:demo.toml:body');

        const upper = await fetchText(`${server.url}/demo.lua`);
        t.includes('uppercase .TOML manifest is loaded', upper.text, 'data-format-provider="plugin-upper"');
        t.includes('uppercase .TOML manifest exposes lua family', upper.text, 'data-format-family="lua"');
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
      const tmp = await makeDir(join(ctx.fixtureTempDir, 'plg04-work'));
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
      // A legacy shared [plugins] table is ignored silently and never affects
      // run-unit composition; a run does not rewrite the shared file, and the
      // next global save drops the table (SET-03).
      await writeText(join(configDir, 'plugins.toml'), '[plugins]\nformat-prettier = false\n');
      const env = { PATH: bin };
      await writeUnitSettings(configDir, 'unit-a', [
        ['core-fs', false],
        ['format-prettier', false],
      ]);

      await withServer({ root, configDir, env, unitName: 'unit-b' }, async (b) => {
        await withServer({ root, configDir, env, unitName: 'unit-a' }, async (a) => {
          // A/B isolation: only the unit's own [plugins] applies.
          const dataA = await fetchText(`${a.url}/data.json`);
          t.excludes('unit A disables prettier only in A', dataA.text, 'data-format-provider');
          t.excludes('unit A has no source provider left for json', dataA.text, 'data-format-provider="prettier-json"');
          t.includes('unit A keeps highlight assets', dataA.text, '/_assets/highlight.js');
          const mdA = await fetchText(`${a.url}/demo.md`);
          t.includes('unit A keeps built-in markdown rendered', mdA.text, 'markdown-body');
          t.includes('unit A keeps built-in export actions', mdA.text, 'export-html');
          const dirA = await fetchText(`${a.url}/`);
          t.includes('unit A keeps built-in media rows', dirA.text, 'data-media="image"');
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
          t.excludes('unit B page does not list a legacy shared [plugins] diagnostic', settingsB.html, '已不再生效');
          t.eq('unit B renders no removed ext feature cards', settingsB.html.includes('data-plugin-id="ext-'), false);
          t.includes('run unit does not rewrite the legacy global [plugins] file', await readTextFile(join(configDir, 'plugins.toml')), 'format-prettier = false');

          // Settings page structure, cards, diagnostics and help for unit A.
          await ctx.withPage(async (page) => {
            await page.goto(newSettingsLink(a));
            const ready = await page.waitFor("document.getElementById('settings-page') !== null", 5000);
            t.eq('run-unit settings page opens via one-time link', ready, true);
            const snap = await page.evaluate(
              cardSnapshotScript([
                'core-fs',
                'format-prettier',
                'format-prettier-java',
                'format-system-rustfmt',
                'format-system-shfmt',
                'plugin.good',
              ]),
            );
            t.eq('plugin groups render in order', snap.groups, ['核心能力', '格式化器']);
            t.eq('removed ext feature cards are absent', snap.extCards, 0);
            t.eq('plugin section lists the six core cards plus formatter cards', [snap.coreCards, snap.cardCount > snap.coreCards], [6, true]);
            t.eq('core plugin cards have no switches', snap.coreInputs, 0);
            t.eq('core cards show the always-on lock', snap.coreLocked, true);
            t.eq('core-fs card is locked with no switch', [snap.ids['core-fs'].locked, snap.ids['core-fs'].checked], [true, null]);
            t.eq('formatter cards render no dependency chips while core provides their dependencies', [snap.depChips, snap.depProblems], [0, 0]);
            t.eq('core plugin override diagnostic is shown', snap.diagnostics.includes('核心插件 core-fs 不可关闭'), true);
            t.excludes('shared [plugins] ignore diagnostic is absent from the plugin footer', snap.diagnostics, '已不再生效');
            t.includes('core plugin override diagnostic mentions config', snap.diagnostics, '已忽略配置');
            t.includes('plugin directory path is listed', snap.pluginDir, configDir);
            t.eq('every plugin card exposes a help trigger', snap.triggers, snap.cardCount);
            t.eq('every help panel is an initially hidden dialog with copy', snap.panels.every((panel) => panel && panel.role === 'dialog' && panel.hidden === true && panel.length > 20), true);
            t.eq('run-unit plugin section omits formatter path inputs', snap.pathInputs, 0);
            t.eq('formatter cards omit stale config-state badges', snap.configStateBadges, 0);
            t.eq('prettier switch is unchecked in unit A', snap.ids['format-prettier'].checked, false);
            t.eq('java prettier switch stays checked in unit A', snap.ids['format-prettier-java'].checked, true);
            t.eq('prettier card help explains handled formats', snap.ids['format-prettier'].helpPanel?.length > 20, true);
            t.eq('disabled formatter card has no status chip', snap.ids['format-prettier'].status, '');
            t.eq('disabled formatter card shows no stale reason', snap.ids['format-prettier'].reason, '');
            t.eq('disabled formatter card has no failure alert', snap.ids['format-prettier'].alert, '');
            t.eq('present system tool card has no failure alert', snap.ids['format-system-rustfmt'].alert, '');
            t.includes('missing system tool card shows an alert', snap.ids['format-system-shfmt'].alert, '找不到可执行文件');
            t.includes('missing system tool alert names command', snap.ids['format-system-shfmt'].reason, 'shfmt');
            t.includes('manifest card is listed as active', snap.ids['plugin.good'].text, 'Good Formatter');
            t.includes('broken manifest diagnostic is listed', snap.diagnostics, '解析失败');
            t.eq('healthy manifest card has no alert', snap.ids['plugin.good'].alert, '');
            t.eq('active core and formatter cards contribute no status chips', snap.statusCount, 0);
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
          t.eq('toggle java prettier off', await toggleInPage(page, 'plugin:format-prettier-java', false), true);
          await clickSaveAndConfirm(page, 'save');
          const savedToast = await page.waitFor(
            "document.getElementById('mirador-toast')?.textContent === '保存成功'",
            4000,
          );
          t.eq('in-place save reports success', savedToast, true);
          const saved = await readTextFile(server.settingsPath);
          t.includes('in-place save persists prettier switch', saved, 'format-prettier = false');
          t.includes('in-place save persists java prettier switch', saved, 'format-prettier-java = false');

          // Host and rendered statuses are still the startup ones.
          const mainStill = await fetchText(`${server.url}/data.json`);
          t.includes('main host still has prettier after in-place save', mainStill.text, 'data-format-provider="prettier-json"');
          t.includes('main host keeps built-in highlight after in-place save', mainStill.text, '/_assets/highlight.js');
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
              return !res.text.includes('data-format-provider') && res.text.includes('/_assets/highlight.js');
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
          t.includes('restart keeps built-in highlight assets', mainAfter.text, '/_assets/highlight.js');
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
            return { prettier: read('format-prettier'), java: read('format-prettier-java'), statuses: document.querySelectorAll('#settings-plugins .plugin-status').length };
          })()`);
          t.eq('restarted settings page shows prettier switch off', restartedCards.prettier.checked, false);
          t.eq('restarted settings page shows java prettier switch off', restartedCards.java.checked, false);
          t.eq('formatter cards omit a disabled status chip', restartedCards.prettier.status, '');
          t.eq('formatter cards omit a disabled reason', restartedCards.prettier.reason, '');
          t.eq('disabled formatter card has no failure alert', restartedCards.prettier.alert, '');
          t.eq('restarted settings page keeps the startup status count', restartedCards.statuses, beforeStatuses);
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
