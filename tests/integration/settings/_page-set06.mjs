import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  fetchText,
  formValues,
  newGlobalSettingsLink,
  openGlobalSession,
  openPage,
  postForm,
  postJson,
  toolDigest,
  waitFor,
  waitMounted,
  waitToast,
} from './_page-helpers.mjs';

export const set06 = {
  id: 'SET-06',
  title: '全局设置页字段、格式化器与工具上传',
  async run(t, ctx) {
    await withServer({
      root: ctx.fixtureRoot,
      unitName: 'set-06',
      noSettings: true,
    }, async (server) => {
      const configDir = await realpath(server.configDir);
      // ================= browser: structure, formatter edit, save ==========
      const link = newGlobalSettingsLink(server);
      const page = await openPage(ctx.browser, link);
      try {
        t.eq('global settings island mounts without errors', [await waitMounted(page), await page.evaluate('window.__miradorIslands.errors.length')], [true, 0]);
        t.eq('global page title', await page.evaluate('document.title'), '全局设置 · mirador');
        t.eq('global heading', await page.evaluate("document.querySelector('h1')?.textContent"), '全局设置');
        t.eq('global page has no topbar', await page.evaluate("document.querySelector('.topbar') === null"), true);
        t.eq('global page body marker', await page.evaluate("document.body.dataset.page + ':' + document.body.dataset.islands"), 'settings:settings');

        const structure = await page.evaluate(`(() => {
          const names = new Set([...document.querySelectorAll('#global-settings-form [name]')].map((el) => el.name));
          const pickers = [...document.querySelectorAll('#global-settings-form .path-picker')].map((picker) => {
            const input = picker.querySelector('.path-picker-input');
            const button = picker.querySelector('.path-picker-button');
            const file = picker.querySelector('input[type="file"]');
            return { inputName: input?.name, fileInput: file?.name, fileAccept: file?.accept || '', label: picker.querySelector('.path-picker-label')?.textContent || '' };
          });
          const formatterNames = pickers.filter((item) => item.inputName?.startsWith('formatter_path_')).map((item) => item.inputName);
          const copyButtons = [...document.querySelectorAll('[data-copy-config]')].map((button) => ({ target: button.dataset.copyConfig, label: button.getAttribute('aria-label'), exists: Boolean(document.querySelector(button.dataset.copyConfig)) }));
          return {
            formAction: document.getElementById('global-settings-form')?.getAttribute('action'),
            formEnctype: document.getElementById('global-settings-form')?.getAttribute('enctype'),
            submitButtons: [...document.querySelectorAll('#global-settings-form button[type="submit"]')].map((b) => [b.value, b.textContent]),
            pickers,
            formatterNames,
            uploadValue: document.querySelector('[name="format_max_upload_bytes_value"]')?.value,
            uploadUnit: document.querySelector('[name="format_max_upload_bytes_unit"]')?.value,
            copyButtons,
            hasPathCard: Boolean(document.querySelector('#settings-config-banner')),
            pathIds: ['settings-plugins-path', 'settings-tools-path'].map((id) => document.getElementById(id)?.textContent || ''),
            hasTrustUi: Boolean(document.querySelector('[data-trust-row], #settings-trust-list, #settings-trust-add, #settings-trust-row-template, [name="trust_revision"], [name^="trust_root_"], [name^="trust_trusted_"], [name^="trust_security_"]')),
            hasTrustCopy: Boolean(document.querySelector('[data-copy-config="#settings-trust-path"]')),
            trustText: /Trust 与安全级别|信任与安全级别|尚无 Trust 记录/.test(document.body.innerText),
            hasTrustHelp: Boolean(document.querySelector('[data-help-trigger="trusted"], [data-help-trigger="security_level"]')),
            helpKeys: [...document.querySelectorAll('[data-help-trigger]')].map((el) => el.dataset.helpTrigger).sort(),
            confirmNote: document.getElementById('settings-confirm-restart')?.textContent || '',
            confirmDesc: document.getElementById('settings-confirm-desc')?.textContent || '',
            revisions: ['plugins_revision', 'csrf'].map((name) => document.querySelector('[name="' + name + '"]')?.value || ''),
            hasTrustRevision: Boolean(document.querySelector('[name="trust_revision"]')),
            hasSettingsRevision: names.has('settings_revision'),
            forbidden: ['max_preview', 'root', 'host', 'port', 'html_port', 'safe', 'plugin:format-prettier', 'tls_cert_path', 'tls_clear', 'formatter_path_missing', 'trusted', 'security_level', 'trust_root_0'].filter((name) => names.has(name)),
            providerBlock: document.body.innerText.includes('插件提供者') || Boolean(document.querySelector('.plugin-provider-list')),
            dialogPresent: Boolean(document.getElementById('settings-confirm-dialog')),
            dialogTitle: document.getElementById('settings-confirm-title')?.textContent,
          };
        })()`);
        t.eq('global form posts multipart to /settings', [structure.formAction, structure.formEnctype], ['/settings?__mirador=settings', 'multipart/form-data']);
        t.eq('global form has one save submit button', structure.submitButtons, [['save', '保存']]);
        t.eq('global path card lists two copyable paths', structure.pathIds.every((value) => value.length > 0) && structure.copyButtons.length === 2, true);
        t.eq('copy buttons target existing elements with labels', structure.copyButtons.every((button) => button.exists && button.label?.startsWith('复制')), true);
        t.includes('path card names the tools directory', structure.pathIds[1], join(configDir, 'tools'));
        t.eq('path card has no Trust row', [structure.hasTrustCopy, structure.trustText, structure.hasTrustUi], [false, false, false]);
        t.eq('nine formatter path pickers with file inputs', structure.formatterNames, [
          'formatter_path_biome', 'formatter_path_rustfmt', 'formatter_path_gofmt', 'formatter_path_ruff',
          'formatter_path_clang-format', 'formatter_path_shfmt', 'formatter_path_fish_indent',
          'formatter_path_stylua', 'formatter_path_tombi',
        ]);
        t.eq('every formatter picker pairs a file input', structure.pickers.every((picker) => picker.fileInput === picker.inputName.replace('formatter_path_', 'formatter_file_')), true);
        t.eq('formatter picker inputs stay one line', await page.evaluate(`(() => {
          const fields = [...document.querySelectorAll('#global-settings-form .settings-field')].filter((field) => field.querySelector('.path-picker'));
          return fields.length === 9 && fields.every((field) => {
            const input = field.querySelector('.path-picker-input').getBoundingClientRect();
            const button = field.querySelector('.path-picker-button').getBoundingClientRect();
            return Math.abs(input.top - button.top) <= 1 && input.right <= button.x + 1;
          });
        })()`), true);
        t.eq('upload limit defaults to 256 M', [structure.uploadValue, structure.uploadUnit], ['256', 'M']);
        t.eq('global help keys are only the upload limit', structure.helpKeys, ['format_max_upload_bytes']);
        t.eq('global help has no Trust or security-level panels', [structure.hasTrustHelp, structure.hasTrustRevision], [false, false]);
        t.eq('global confirm dialog note is present', structure.confirmNote.includes('保存不影响正在运行的实例，重启后生效。'), true);
        t.eq('global confirm dialog title', structure.dialogTitle, '确认保存设置');
        t.eq('global revisions are present and non-empty', structure.revisions.every((value) => value.length > 0), true);
        t.eq('global page omits run-unit fields and plugin providers', [structure.hasSettingsRevision, structure.forbidden, structure.providerBlock], [false, [], false]);
        t.eq('global page has the confirmation dialog in its shell', structure.dialogPresent, true);

        await page.evaluate(`(() => {
          const biome = document.querySelector('input[name="formatter_path_biome"]');
          biome.value = '/tmp/set-06-biome';
          biome.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        await page.evaluate("window.__preSave = { node: document.getElementById('settings-page'), revisions: [document.querySelector('[name=plugins_revision]').value] }; window.scrollTo(0, 240); window.__preSave.scrollY = window.scrollY;");
        const preRevisions = await page.evaluate('window.__preSave.revisions');
        await page.evaluate("document.querySelector('#global-settings-form button[type=\"submit\"]').click()");
        t.eq('global save opens the confirmation dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        const confirm = await page.evaluate(`(() => ({
          desc: document.getElementById('settings-confirm-desc')?.textContent,
          note: document.getElementById('settings-confirm-restart')?.textContent,
          groups: [...document.querySelectorAll('.settings-confirm-group')].map((group) => ({
            title: group.querySelector('.settings-confirm-group-title')?.textContent,
            count: group.querySelector('.settings-confirm-group-count')?.textContent,
            items: [...group.querySelectorAll('.settings-confirm-item')].map((item) => [item.querySelector('.settings-confirm-field')?.textContent, item.querySelector('.settings-confirm-value')?.textContent]),
          })),
          confirmText: document.getElementById('settings-confirm-confirm')?.textContent,
        }))()`);
        t.eq('global confirm description counts the changes', confirm.desc, '共 1 项修改，确认后保存到全局配置。');
        t.includes('global confirm keeps the restart note', confirm.note, '保存不影响正在运行的实例，重启后生效。');
        t.eq('global confirm groups the formatter edit', confirm.groups.map((group) => [group.title, group.count]), [['格式化器与工具', '1 项']]);
        t.eq('confirm lists the formatter path change', confirm.groups[0].items.map((item) => item[1]), ['/tmp/set-06-biome']);
        t.includes('confirm labels the formatter path field', confirm.groups[0].items[0][0], 'Biome');

        // save in place: toast duration, same DOM node, scroll, revisions, files
        await page.evaluate(`(() => {
          window.__toastLog = {};
          new MutationObserver(() => {
            const toast = document.getElementById('mirador-toast');
            if (toast && !window.__toastLog.shownAt) window.__toastLog.shownAt = performance.now();
            if (!toast && window.__toastLog.shownAt && !window.__toastLog.removedAt) window.__toastLog.removedAt = performance.now();
          }).observe(document.body, { childList: true });
          document.getElementById('settings-confirm-confirm').click();
        })()`);
        t.eq('global save shows the success toast', await waitToast(page), true);
        const saved = await page.evaluate(`(() => ({
          dialogOpen: document.getElementById('settings-confirm-dialog')?.open,
          sameNode: window.__preSave.node === document.getElementById('settings-page'),
          scrollY: window.scrollY,
          savedNotice: document.getElementById('settings-saved-status') !== null,
          revisions: [document.querySelector('[name=plugins_revision]').value],
          errors: window.__miradorIslands.errors,
        }))()`);
        t.eq('global save closes the dialog and keeps the DOM node', [saved.dialogOpen, saved.sameNode], [false, true]);
        t.eq('global save keeps the scroll position', saved.scrollY, await page.evaluate('window.__preSave.scrollY'));
        t.eq('global JSON save does not add the page-top notice', saved.savedNotice, false);
        t.eq('global save refreshes the plugins revision', [saved.revisions[0] !== preRevisions[0], saved.revisions[0].length > 0], [true, true]);
        t.eq('global save keeps no island errors', saved.errors, []);
        await waitFor(page, 'window.__toastLog && window.__toastLog.removedAt', 3000);
        const toastDuration = await page.evaluate('window.__toastLog.removedAt - window.__toastLog.shownAt');
        t.eq('global toast disappears in about one second', toastDuration >= 850 && toastDuration <= 1300, true, `${Math.round(toastDuration)}ms`);

        const pluginToml = await readFile(join(configDir, 'plugins.toml'), 'utf8');
        t.includes('plugins.toml persists the formatter path', pluginToml, 'biome = "/tmp/set-06-biome"');
        t.eq('global save creates no trust.toml', (await readdir(configDir)).includes('trust.toml'), false);
        const liveMain = await fetchText(`${server.url}/doc.md`);
        t.eq('global save does not change the running instance', liveMain.status, 200);
        t.includes('running instance keeps its strict CSP after global save', liveMain.headers.get('content-security-policy') || '', "default-src 'none'");

        // second save still opens confirmation (baseline refreshed)
        await page.evaluate(`(() => {
          const input = document.querySelector('input[name="formatter_path_biome"]');
          input.value = '/tmp/set-06-biome-2';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#global-settings-form button[type="submit"]').click();
        })()`);
        t.eq('a second global edit still opens the confirmation', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 2500), true);
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");

        for (const [width, height] of [[768, 1024], [390, 844], [320, 720]]) {
          await page.setViewport(width, height);
          await waitFor(page, 'document.documentElement.scrollWidth <= innerWidth', 1200);
          const responsive = await page.evaluate(`(() => {
            const field = document.querySelector('#global-settings-form .settings-field');
            const input = field.querySelector('.path-picker-input').getBoundingClientRect();
            const button = field.querySelector('.path-picker-button').getBoundingClientRect();
            return {
              docWidth: document.documentElement.scrollWidth,
              inputVisible: input.width > 0,
              buttonVisible: button.width > 0,
            };
          })()`);
          t.eq(`global settings has no horizontal overflow at ${width}px`, responsive.docWidth <= width, true);
          t.eq(`formatter path controls stay visible at ${width}px`, [responsive.inputVisible, responsive.buttonVisible], [true, true]);
        }
        await page.setViewport(1440, 900);
      } finally {
        await page.close();
      }

      // ================= HTTP: uploads, validation, revisions, flash ========
      let session = await openGlobalSession(server);
      let html = session.html;
      const clean = session.clean;
      const cookie = session.cookie;
      const fresh = async () => {
        session = await openGlobalSession(server);
        html = session.html;
        return { clean: session.clean, cookie: session.cookie, values: formValues(html) };
      };
      let current = { clean, cookie, values: formValues(html) };
      const save = (overrides, options = {}) => postJson(current.clean, current.cookie, { ...current.values, action: 'save', ...overrides }, options);
      const pluginsBeforeErrors = await readFile(join(configDir, 'plugins.toml'), 'utf8');
      const toolsBefore = await readdir(join(configDir, 'tools')).catch(() => []);

      const badTool = await save({ formatter_path_nope: '/tmp/nope' });
      t.eq('unknown formatter tool is rejected', [badTool.status, badTool.body.error], [400, '不支持的格式化工具：nope']);
      const relativeBiome = await save({ formatter_path_biome: 'bin/biome' });
      t.eq('relative formatter path is rejected', [relativeBiome.status, relativeBiome.body.error], [400, 'biome 的路径必须是服务器上的绝对路径']);
      const newlineBiome = await save({ formatter_path_biome: '/tmp/a\nb' });
      t.eq('newline formatter path is rejected', [newlineBiome.status, newlineBiome.body.error], [400, 'biome 的路径格式不正确']);
      const zeroLimit = await save({ format_max_upload_bytes_value: '0', format_max_upload_bytes_unit: 'B' });
      t.eq('zero upload limit is rejected', [zeroLimit.status, zeroLimit.body.error, zeroLimit.body.field], [400, '格式化器上传上限必须大于 0', 'format_max_upload_bytes_value']);
      const badLimit = await save({ format_max_upload_bytes_value: 'abc', format_max_upload_bytes_unit: 'M' });
      t.eq('non-numeric upload limit is rejected', [badLimit.status, badLimit.body.error.includes('必须是 0 或正整数')], [400, true]);
      t.eq('rejected global edits leave plugins and tools untouched', [
        await readFile(join(configDir, 'plugins.toml'), 'utf8') === pluginsBeforeErrors,
        JSON.stringify(await readdir(join(configDir, 'tools')).catch(() => [])) === JSON.stringify(toolsBefore),
      ], [true, true]);

      // stale revisions and missing revisions with transaction ordering
      const oldValues = current.values;
      const one = await save({ formatter_path_biome: '/tmp/set-06-one' });
      t.eq('valid global save with stale baseline setup succeeds', one.status, 200);
      const beforeStale = await readFile(join(configDir, 'plugins.toml'), 'utf8');
      current = await fresh();
      const stalePlugins = await postJson(current.clean, current.cookie, { ...current.values, action: 'save', plugins_revision: oldValues.plugins_revision, formatter_path_biome: '/tmp/stale-plugins' });
      t.eq('stale plugins revision answers 409', [stalePlugins.status, stalePlugins.body.error.includes('插件配置已被其他实例修改')], [409, true]);
      t.eq('stale global saves leave configs unchanged', await readFile(join(configDir, 'plugins.toml'), 'utf8') === beforeStale, true);

      const uploadTooBig = await postJson(current.clean, current.cookie, {
        ...current.values, action: 'save', format_max_upload_bytes_value: '16', format_max_upload_bytes_unit: 'B',
      }, { files: [{ name: 'formatter_file_biome', filename: 'biome', bytes: `#!/bin/sh\n${'#'.repeat(64)}\n` }] });
      t.eq('oversized tool upload answers 413', [uploadTooBig.status, uploadTooBig.body.error], [413, '可执行文件超过上传上限（16 字节）']);
      t.eq('rejected upload writes no tool file', JSON.stringify(await readdir(join(configDir, 'tools')).catch(() => [])) === JSON.stringify(toolsBefore), true);

      const toolScript = `#!/bin/sh\nprintf '{"ok":true}'\n# ${Date.now()}\n`;
      const uploadOk = await postJson(current.clean, current.cookie, {
        ...current.values, action: 'save', format_max_upload_bytes_value: '1024', format_max_upload_bytes_unit: 'B',
      }, { files: [{ name: 'formatter_file_biome', filename: 'biome', bytes: toolScript }] });
      t.eq('raising the limit in the same save accepts the upload', uploadOk.status, 200);
      const toolName = `biome-${toolDigest(toolScript)}`;
      const toolPath = join(configDir, 'tools', toolName);
      const toolsAfter = await readdir(join(configDir, 'tools')).catch(() => []);
      t.includes('tool upload is content addressed', toolsAfter, toolName);
      t.eq('uploaded tool content matches', await readFile(toolPath, 'utf8'), toolScript);
      if (process.platform !== 'win32') t.eq('uploaded tool is executable', (await stat(toolPath)).mode & 0o777, 0o755);
      t.includes('uploaded tool path persists to plugins.toml', await readFile(join(configDir, 'plugins.toml'), 'utf8'), `biome = ${JSON.stringify(toolPath)}`);
      t.includes('same-save upload limit persists', await readFile(join(configDir, 'plugins.toml'), 'utf8'), 'format_max_upload_bytes = "1024"');

      current = await fresh();
      const toolsBeforeStaleUpload = await readdir(join(configDir, 'tools')).catch(() => []);
      const stalePluginUpload = await postJson(current.clean, current.cookie, {
        ...current.values, action: 'save', plugins_revision: oldValues.plugins_revision,
      }, { files: [{ name: 'formatter_file_biome', filename: 'biome', bytes: '#!/bin/sh\n# stale upload\n' }] });
      t.eq('stale plugins revision blocks a same-save upload with 409', stalePluginUpload.status, 409);
      t.eq('stale plugins transaction writes no tool file', JSON.stringify(await readdir(join(configDir, 'tools')).catch(() => [])) === JSON.stringify(toolsBeforeStaleUpload), true);

      // Reopen the settings session before the next POST: a 409 multipart
      // rejection can leave the client's pooled connection closed by the time
      // the following upload is sent (seen as a transient "fetch failed" on CI).
      current = await fresh();
      const unsupportedUpload = await postJson(current.clean, current.cookie, { ...current.values, action: 'save' }, {
        files: [{ name: 'formatter_file_nope', filename: 'nope', bytes: '#!/bin/sh\n' }],
      });
      t.eq('unsupported tool upload is rejected early', [unsupportedUpload.status, unsupportedUpload.body.error], [400, '不支持的格式化工具上传']);

      current = await fresh();
      const missingPlugins = await postJson(current.clean, current.cookie, { ...current.values, action: 'save', plugins_revision: '' });
      t.eq('missing plugins revision is rejected', [missingPlugins.status, missingPlugins.body.error], [400, '全局设置页缺少配置版本，请刷新设置页后重试']);
      const badCsrf = await postJson(current.clean, current.cookie, { ...current.values, action: 'save', csrf: 'bad-csrf' });
      t.eq('bad csrf is rejected with 403', [badCsrf.status, badCsrf.body.error], [403, '设置请求已失效，请刷新设置页后重试']);
      const badOrigin = await postJson(current.clean, current.cookie, { ...current.values, action: 'save' }, { headers: { origin: 'http://evil.test' } });
      t.eq('cross-origin global save is rejected with 403', [badOrigin.status, badOrigin.body.error], [403, '不允许的跨站提交']);

      // formatter path replacement
      current = await fresh();
      const replace = await postJson(current.clean, current.cookie, {
        ...current.values, action: 'save',
        formatter_path_biome: '/tmp/set-06-a', formatter_path_rustfmt: '', formatter_path_gofmt: '/tmp/set-06-b',
      });
      t.eq('formatter path replacement succeeds', replace.status, 200);
      const replacedPlugins = await readFile(join(configDir, 'plugins.toml'), 'utf8');
      t.includes('replacement keeps the listed formatter paths', replacedPlugins, 'biome = "/tmp/set-06-a"');
      t.includes('replacement includes the second path', replacedPlugins, 'gofmt = "/tmp/set-06-b"');
      t.eq('replacement drops the omitted tool path', replacedPlugins.includes('tools/biome-'), false);

      // success JSON shape + plain 303 flash + JSON no flash
      current = await fresh();
      const jsonOk = await save({ formatter_path_biome: '/tmp/set-06-json' });
      t.eq('global JSON save returns ok/action/redirect and the plugins revision', [
        jsonOk.status, jsonOk.body.ok, jsonOk.body.action, jsonOk.body.redirect,
        typeof jsonOk.body.plugins_revision,
      ], [200, true, 'save', '/settings?__mirador=settings', 'string']);
      t.eq('global JSON save has no settings_revision or trust_revision field', ['settings_revision' in jsonOk.body, 'trust_revision' in jsonOk.body], [false, false]);
      current = await fresh();
      const plain = await postForm(current.clean, current.cookie, { ...current.values, action: 'save', formatter_path_biome: '/tmp/set-06-plain' }, { accept: 'text/html' });
      t.eq('plain global save redirects 303', [plain.status, plain.headers.get('location')], [303, '/settings?__mirador=settings']);
      const flashPage = await fetchText(current.clean, { headers: { cookie: current.cookie } });
      t.includes('plain global save renders the saved notice', flashPage.text, 'id="settings-saved-status" role="status">全局设置已保存。');
      const afterFlash = await fetchText(current.clean, { headers: { cookie: current.cookie } });
      t.eq('global flash is one-shot', afterFlash.text.includes('全局设置已保存。'), false);
    });
  },
};
