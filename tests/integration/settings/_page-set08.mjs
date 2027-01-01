import { chmod, readFile, readdir, realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setNetworkLatency, waitHttp, withServer } from '../../support/harness.mjs';
import {
  cleanUrl,
  fetchText,
  formValues,
  newSettingsLink,
  openPage,
  openSettingsLink,
  postJson,
  pressEscape,
  setFileBytes,
  setValue,
  sleep,
  waitFor,
  waitMounted,
  waitToast,
  waitUntil,
} from './_page-helpers.mjs';

async function holdPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function openDialog(page, timeout = 3000) {
  return waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", timeout);
}

async function dialogState(page) {
  return page.evaluate(`(() => ({
    open: Boolean(document.getElementById('settings-confirm-dialog')?.open),
    error: document.getElementById('settings-confirm-error')?.textContent || '',
    errorHidden: Boolean(document.getElementById('settings-confirm-error')?.hidden),
    gotoHidden: Boolean(document.getElementById('settings-confirm-goto')?.hidden),
    gotoText: document.getElementById('settings-confirm-goto')?.textContent || '',
    confirmText: document.getElementById('settings-confirm-confirm')?.textContent || '',
    busy: document.getElementById('settings-confirm-dialog')?.getAttribute('aria-busy'),
    activeId: document.activeElement?.id || document.activeElement?.tagName,
    cancelDisabled: Boolean(document.getElementById('settings-confirm-cancel')?.disabled),
    confirmDisabled: Boolean(document.getElementById('settings-confirm-confirm')?.disabled),
  }))()`);
}

async function submit(page, action = 'save') {
  return page.evaluate(`document.querySelector('button[value="${action}"]')?.click()`);
}

async function waitToastGone(page) {
  return waitUntil(() => page.evaluate("document.getElementById('mirador-toast') === null"), { timeout: 3000, interval: 80 });
}

export const set08 = {
  id: 'SET-08',
  title: '保存确认、revision 冲突、错误恢复与反馈',
  async run(t, ctx) {
    const altRoot = await realpath(join(ctx.fixtureRoot, 'alt'));
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-08', noSettings: true }, async (server) => {
      const configDir = await realpath(server.configDir);
      const settingsPath = join(configDir, 'instances', 'set-08', 'settings.toml');
      const readSettings = () => readFile(settingsPath, 'utf8');
      const pages = [];
      const newPage = async () => {
        const link = newSettingsLink(server);
        const page = await openPage(ctx.browser, link);
        pages.push(page);
        t.eq('settings island mounts for SET-08', await waitMounted(page), true);
        return { page, link, clean: cleanUrl(new URL(link).origin) };
      };
      try {
        // ---------- no changes: direct submit without confirmation ----------
        let { page, clean } = await newPage();
        await page.evaluate(`window.__dialogEverOpened = false;
          new MutationObserver(() => { if (document.getElementById('settings-confirm-dialog')?.open) window.__dialogEverOpened = true; })
            .observe(document.getElementById('settings-confirm-dialog'), { attributes: true, attributeFilter: ['open'] });`);
        await submit(page, 'save');
        t.eq('no-change save succeeds in place with toast', await waitToast(page), true);
        const noChange = await page.evaluate(`({
          dialogOpened: window.__dialogEverOpened,
          dialogOpen: Boolean(document.getElementById('settings-confirm-dialog')?.open),
          savedNotice: document.getElementById('settings-saved-status') !== null,
        })`);
        t.eq('no-change save never opens the dialog', noChange.dialogOpened, false);
        t.eq('no-change save hides the page-top notice', [noChange.dialogOpen, noChange.savedNotice], [false, false]);
        await waitToastGone(page);

        // ---------- confirmation content, grouping, path wrapping ----------
        await page.evaluate("window.scrollTo(0, 240);");
        const scrollBefore = await page.evaluate('window.scrollY');
        await setValue(page, 'input[name="root_path_0"]', altRoot);
        await setValue(page, 'input[name="max_preview_value"]', '21');
        await submit(page, 'save');
        t.eq('edits open the confirmation dialog', await openDialog(page), true);
        const confirm = await page.evaluate(`(() => {
          const items = [...document.querySelectorAll('#settings-confirm-changes-list .settings-confirm-item')];
          const rootValue = items.find((item) => item.querySelector('.settings-confirm-field')?.textContent === '根目录')?.querySelector('.settings-confirm-value');
          return {
            title: document.getElementById('settings-confirm-title')?.textContent,
            desc: document.getElementById('settings-confirm-desc')?.textContent,
            confirmText: document.getElementById('settings-confirm-confirm')?.textContent,
            groups: [...document.querySelectorAll('.settings-confirm-group')].map((group) => ({
              title: group.querySelector('.settings-confirm-group-title')?.textContent,
              count: group.querySelector('.settings-confirm-group-count')?.textContent,
              items: [...group.querySelectorAll('.settings-confirm-item')].map((item) => [item.querySelector('.settings-confirm-field')?.textContent, item.querySelector('.settings-confirm-value')?.textContent]),
            })),
            rootClass: rootValue?.className || '',
            rootWbr: rootValue?.querySelectorAll('wbr').length || 0,
            rootText: rootValue?.textContent || '',
          };
        })()`);
        t.eq('confirmation title and button are for a plain save', [confirm.title, confirm.confirmText], ['确认保存设置', '确认保存']);
        t.eq('confirmation description counts changes', confirm.desc, '共 2 项配置将写入运行单元配置，确认后立即保存。');
        t.eq('confirmation groups edits by settings section', confirm.groups.map((group) => [group.title, group.count]), [['服务', '1 项'], ['内容与预览', '1 项']]);
        const contentItems = confirm.groups[1].items;
        t.eq('confirmation formats the size value', contentItems.map((item) => [item[0], item[1]]).sort(), [['预览上限（max-preview）', '21 MB']]);
        t.eq('root list shows as one item ordered as name：path and wraps long paths', [confirm.rootText, confirm.rootClass.includes('is-path'), confirm.rootWbr > 1], [`default：${altRoot}`, true, true]);

        // restart button copy and cancel
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
        t.eq('cancel closes the dialog without saving', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === false", 2000), true);
        t.eq('cancel keeps form edits and leaves settings.toml unchanged', [await page.evaluate("document.querySelector('input[name=root_path_0]').value"), (await readSettings()).includes(altRoot)], [altRoot, false]);
        await submit(page, 'restart');
        t.eq('restart opens the same dialog with restart copy', await openDialog(page), true);
        t.eq('restart confirm button asks to save and restart', await page.evaluate("document.getElementById('settings-confirm-confirm').textContent"), '确认保存并重启');
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
        await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === false", 2000);
        await submit(page, 'save');
        await openDialog(page);
        t.eq('after cancelling restart, save button copy resets', await page.evaluate("document.getElementById('settings-confirm-confirm').textContent"), '确认保存');

        // ---------- saving disables cancel and Escape; toast, node, scroll ---
        await page.evaluate(`(() => {
          window.__toastLog = {};
          new MutationObserver(() => {
            const toast = document.getElementById('mirador-toast');
            if (toast && !window.__toastLog.shownAt) window.__toastLog.shownAt = performance.now();
            if (!toast && window.__toastLog.shownAt && !window.__toastLog.removedAt) window.__toastLog.removedAt = performance.now();
          }).observe(document.body, { childList: true });
          window.__preInlineSave = { node: document.getElementById('settings-page'), scrollY: window.scrollY };
        })()`);
        await setNetworkLatency(page, 700);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('in-flight save marks the dialog busy', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.getAttribute('aria-busy') === 'true'", 2000), true);
        const busyState = await dialogState(page);
        t.eq('in-flight save disables confirm and cancel', [busyState.confirmDisabled, busyState.cancelDisabled], [true, true]);
        t.eq('in-flight save keeps focus on the dialog', busyState.activeId, 'settings-confirm-dialog');
        t.eq('long in-flight save reveals the busy row after the anti-flash delay',
          await waitFor(page, "document.getElementById('settings-confirm-busy')?.hidden === false && document.getElementById('settings-confirm-busy-text')?.textContent === '正在保存设置…' && document.getElementById('settings-confirm-progress')?.hidden === true", 2000), true);
        t.eq('busy row dims both dialog buttons while saving',
          await page.evaluate(`['settings-confirm-confirm','settings-confirm-cancel'].map((id) => getComputedStyle(document.getElementById(id)).opacity)`),
          ['0.55', '0.55']);
        await pressEscape(page);
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
        t.eq('in-flight save cannot be dismissed by Escape or cancel', await page.evaluate("document.getElementById('settings-confirm-dialog')?.open === true"), true);
        t.eq('save shows the success toast', await waitToast(page, '保存成功', 7000), true);
        await setNetworkLatency(page, 0);
        const afterInline = await page.evaluate(`(() => ({
          busy: document.getElementById('settings-confirm-dialog')?.getAttribute('aria-busy'),
          busyRowHidden: document.getElementById('settings-confirm-busy')?.hidden,
          open: document.getElementById('settings-confirm-dialog')?.open,
          sameNode: window.__preInlineSave.node === document.getElementById('settings-page'),
          scrollY: window.scrollY,
          notice: document.getElementById('settings-saved-status') !== null,
          errorBanner: document.getElementById('settings-inline-error') !== null,
        }))()`);
        t.eq('inline save closes the dialog and clears busy', [afterInline.open, afterInline.busy, afterInline.busyRowHidden], [false, null, true]);
        t.eq('inline save keeps the DOM node and scroll position', [afterInline.sameNode, afterInline.scrollY === scrollBefore], [true, true]);
        t.eq('inline save shows no page-top notice or error banner', [afterInline.notice, afterInline.errorBanner], [false, false]);
        await waitFor(page, 'window.__toastLog && window.__toastLog.removedAt', 3000);
        const duration = await page.evaluate('window.__toastLog.removedAt - window.__toastLog.shownAt');
        // The toast timer is 1000 ms; allow generous scheduling jitter on loaded
        // machines while still rejecting instant or sticky toasts.
        t.eq('success toast disappears after about one second', duration >= 850 && duration <= 2000, true, `${Math.round(duration)}ms`);
        const savedSettingsText = await readSettings();
        t.eq('saved edits reached settings.toml', [savedSettingsText.includes('[roots]') && savedSettingsText.includes(`default = ${JSON.stringify(altRoot)}`), savedSettingsText.includes('max_preview = "21M"')], [true, true]);
        // baseline refreshed: a second save with no edits is direct.
        await waitToastGone(page);
        await page.evaluate("window.__dialogEverOpened = false");
        await submit(page, 'save');
        t.eq('after a successful save a no-change save is direct again', [await waitToast(page), await page.evaluate('window.__dialogEverOpened')], [true, false]);
        await waitToastGone(page);

        // ---------- connection limits: group title, label and save ---------
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '连接与并发').open = true`);
        const currentMaxConnections = await page.evaluate("document.querySelector('input[name=max_connections]').value");
        const nextMaxConnections = String(Number(currentMaxConnections) + 1);
        await setValue(page, 'input[name="max_connections"]', nextMaxConnections);
        await submit(page, 'save');
        t.eq('editing a connection limit opens the confirmation dialog', await openDialog(page), true);
        const connectionConfirm = await page.evaluate(`(() => [...document.querySelectorAll('.settings-confirm-group')].map((group) => [
          group.querySelector('.settings-confirm-group-title')?.textContent,
          group.querySelector('.settings-confirm-group-count')?.textContent,
          [...group.querySelectorAll('.settings-confirm-item')].map((item) => [item.querySelector('.settings-confirm-field')?.textContent, item.querySelector('.settings-confirm-value')?.textContent]),
        ]))()`);
        t.eq('confirmation lists the connection limit under its own group', connectionConfirm, [['连接与并发', '1 项', [['最大连接数', nextMaxConnections]]]]);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('confirming the connection limit saves in place', await waitToast(page, '保存成功', 7000), true);
        await waitToastGone(page);
        t.eq('connection limit reaches settings.toml', (await readSettings()).includes(`max_connections = ${nextMaxConnections}`), true);

        // ---------- 400 with field mapping, dialog stays, goto reveals --------
        const busy = await holdPort();
        try {
          await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '服务').open = true`);
          await setValue(page, 'input[name="port"]', String(busy.port));
          await submit(page, 'save');
          await openDialog(page);
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          t.eq('400 field error stays inside the dialog', await waitFor(page, `document.getElementById('settings-confirm-error')?.textContent.includes('无法监听 127.0.0.1:${busy.port}，端口可能被占用')`, 4000), true);
          const bad400 = await dialogState(page);
          t.eq('400 keeps the dialog open with a goto action', [bad400.open, bad400.gotoHidden, bad400.gotoText], [true, false, '定位到「监听端口」']);
          t.eq('400 marks the server field and reveals its group', await page.evaluate(`({
            fieldError: document.getElementById('settings-error-port')?.textContent,
            invalid: document.querySelector('[name=port]').getAttribute('aria-invalid'),
            groupOpen: document.querySelector('[name=port]').closest('details').open,
            value: document.querySelector('[name=port]').value,
          })`), {
            fieldError: `无法监听 127.0.0.1:${busy.port}，端口可能被占用`,
            invalid: 'true',
            groupOpen: true,
            value: String(busy.port),
          });
          await page.evaluate("document.getElementById('settings-confirm-goto').click()");
          t.eq('goto closes the dialog and focuses the field', await page.evaluate(`({
            open: document.getElementById('settings-confirm-dialog')?.open,
            focused: document.activeElement === document.querySelector('[name=port]'),
          })`), { open: false, focused: true });
          t.eq('400 save leaves settings.toml unchanged', (await readSettings()).includes('port = ' + busy.port), false);
        } finally {
          await busy.close();
        }
        await setValue(page, 'input[name="port"]', String(server.port));
        await page.evaluate("document.querySelector('[name=port]').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))");

        // ---------- 403 CSRF stays in dialog --------------------------------
        await setValue(page, 'input[name="max_preview_value"]', '22');
        await page.evaluate("document.querySelector('[name=csrf]').value = 'bad-csrf'");
        await submit(page, 'save');
        await openDialog(page);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('403 CSRF error stays inside the dialog', await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent === '设置请求已失效，请刷新设置页后重试'", 4000), true);
        const state403 = await dialogState(page);
        t.eq('403 has no field goto and keeps the dialog open', [state403.open, state403.gotoHidden], [true, true]);
        t.eq('403 save leaves max_preview unchanged', (await readSettings()).includes('max_preview = "22M"'), false);
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
        await page.reload();
        await waitMounted(page);

        // ---------- 413 TLS upload over 1 MB --------------------------------
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === 'TLS 与诊断').open = true`);
        await setFileBytes(page, 'input[name="tls_cert_file"]', 'big.pem', 1024 * 1024 + 16, { type: 'application/x-pem-file' });
        await setValue(page, 'input[name="max_preview_value"]', '23');
        await submit(page, 'save');
        await openDialog(page);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('413 upload error stays inside the dialog', await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent === 'TLS 文件不能超过 1 MB'", 4000), true);
        const state413 = await dialogState(page);
        t.eq('413 has no field goto', [state413.open, state413.gotoHidden], [true, true]);
        t.eq('413 rejected upload writes no tls directory', (await readdir(join(configDir, 'instances', 'set-08', 'tls')).catch(() => [])).length, 0);
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
        await page.reload();
        await waitMounted(page);

        // ---------- 409 stale revision across two tabs, then recovery --------
        const pageB = await ctx.browser.openPage();
        pages.push(pageB);
        await pageB.setViewport(1440, 900);
        await pageB.goto(clean);
        await waitMounted(pageB);
        await setValue(page, 'input[name="max_preview_value"]', '24');
        await submit(page, 'save');
        await openDialog(page);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('first tab saves before the conflict', await waitToast(page), true);
        const revisionA = await page.evaluate("document.querySelector('[name=settings_revision]').value");
        await setValue(pageB, 'input[name="max_preview_value"]', '25');
        await submit(pageB, 'save');
        await openDialog(pageB);
        await pageB.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('stale tab gets 409 inside its dialog', await waitFor(pageB, "document.getElementById('settings-confirm-error')?.textContent === '保存设置失败：配置已被其他实例修改，请刷新设置页后重试'", 4000), true);
        const state409 = await dialogState(pageB);
        t.eq('409 keeps the dialog open without field goto', [state409.open, state409.gotoHidden], [true, true]);
        t.eq('409 preserves the stale tab value and keeps the winner', [await pageB.evaluate("document.querySelector('[name=max_preview_value]').value"), (await readSettings()).includes('max_preview = "24M"')], ['25', true]);
        t.eq('409 did not change the stored revision', await page.evaluate("document.querySelector('[name=settings_revision]').value"), revisionA);
        await pageB.evaluate("document.getElementById('settings-confirm-cancel').click()");
        await pageB.reload();
        await waitMounted(pageB);
        await setValue(pageB, 'input[name="max_preview_value"]', '25');
        await submit(pageB, 'save');
        await openDialog(pageB);
        await pageB.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('refreshed stale tab can save again', await waitToast(pageB), true);
        t.eq('recovered tab persists its value', (await readSettings()).includes('max_preview = "25M"'), true);
        await waitToastGone(page);
        await waitToastGone(pageB).catch(() => {});

        // ---------- 404 session ended while dialog is open -------------------
        await page.reload();
        await waitMounted(page);
        await setValue(page, 'input[name="max_preview_value"]', '26');
        await submit(page, 'save');
        await openDialog(page);
        const locker = await ctx.browser.openPage();
        await locker.setViewport(1200, 800);
        await locker.goto(clean);
        await waitMounted(locker);
        let locked = false;
        for (let attempt = 0; attempt < 4 && !locked; attempt += 1) {
          await sleep(200);
          await locker.evaluate("fetch('/settings/lock?__mirador=settings', { method: 'POST', credentials: 'same-origin' }).then((r) => r.status)");
          locked = await waitUntil(async () => (await locker.evaluate(`fetch('/settings?__mirador=settings&ping=1', { credentials: 'same-origin' }).then((r) => r.status)`)) === 404, { timeout: 900, interval: 70 });
        }
        await locker.close();
        t.eq('locker page invalidated the shared session', locked, true);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('404 session error stays inside the dialog', await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent?.includes('设置链接已失效，本次保存未执行')", 4000), true);
        const state404 = await dialogState(page);
        t.includes('404 error names the unit command', state404.error, 'mirador settings-link set-08');
        t.eq('404 has no field goto and keeps the dialog open', [state404.open, state404.gotoHidden], [true, true]);
        await page.close();
        pages.splice(pages.indexOf(page), 1);
        await pageB.close();
        pages.splice(pages.indexOf(pageB), 1);

        // ---------- 500 restart request failure (read-only run dir) ----------
        ({ page } = await newPage());
        await setValue(page, 'input[name="max_preview_value"]', '28');
        await submit(page, 'restart');
        await openDialog(page);
        await chmod(join(configDir, 'run'), 0o555);
        try {
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          t.eq('500 restart failure stays inside the dialog', await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent?.includes('请求重启服务失败')", 5000), true);
          const state500 = await dialogState(page);
          t.eq('500 has no field goto and keeps the dialog open', [state500.open, state500.gotoHidden], [true, true]);
          t.eq('observed boundary: restart failure still persisted settings.toml', (await readSettings()).includes('max_preview = "28M"'), true);
          t.eq('failed restart keeps the link/session alive', await page.evaluate("document.getElementById('settings-confirm-dialog')?.open"), true);
        } finally {
          await chmod(join(configDir, 'run'), 0o755);
        }
        await page.evaluate("document.getElementById('settings-confirm-cancel').click()");

        // ---------- data-open-confirm restores the dialog from a plain POST ---
        await page.evaluate(`(() => {
          const form = document.createElement('form');
          form.method = 'post';
          form.action = '/settings?__mirador=settings';
          form.enctype = 'multipart/form-data';
          const add = (name, value) => { const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = value; form.appendChild(input); };
          add('csrf', document.querySelector('[name=csrf]').value);
          add('settings_revision', document.querySelector('[name=settings_revision]').value);
          add('host', '127.0.0.1');
          add('port', '${server.port}');
          add('root_name_0', 'default');
          add('root_path_0', '/definitely/missing-dir');
          add('action', 'restart');
          document.body.appendChild(form);
          form.submit();
        })()`);
        await waitFor(page, "document.readyState === 'complete' && document.getElementById('settings-confirm-dialog')?.dataset.openConfirm === '1'", 5000);
        await openDialog(page);
        const restored = await page.evaluate(`(() => ({
          error: document.getElementById('settings-confirm-error')?.textContent,
          gotoHidden: document.getElementById('settings-confirm-goto')?.hidden,
          gotoText: document.getElementById('settings-confirm-goto')?.textContent,
          confirmText: document.getElementById('settings-confirm-confirm')?.textContent,
          fieldError: document.getElementById('settings-error-root_path_0')?.textContent,
          invalid: document.querySelector('[name=root_path_0]').getAttribute('aria-invalid'),
          groupOpen: document.querySelector('[name=root_path_0]').closest('details').open,
          rootValue: document.querySelector('[name=root_path_0]').value,
          url: location.pathname + location.search,
        }))()`);
        t.eq('data-open-confirm reopens the dialog with server error and field', {
          error: restored.error, gotoHidden: restored.gotoHidden, gotoText: restored.gotoText,
          confirmText: restored.confirmText, fieldError: restored.fieldError, invalid: restored.invalid,
          groupOpen: restored.groupOpen, rootValue: restored.rootValue, url: restored.url,
        }, {
          error: '根目录不存在或无法访问：/definitely/missing-dir',
          gotoHidden: false,
          gotoText: '定位到「根目录」',
          confirmText: '确认保存并重启',
          fieldError: '根目录不存在或无法访问：/definitely/missing-dir',
          invalid: 'true',
          groupOpen: true,
          rootValue: '/definitely/missing-dir',
          url: '/settings?__mirador=settings',
        });
        await page.evaluate("document.getElementById('settings-confirm-goto').click()");
        t.eq('restored dialog goto focuses the invalid field', await page.evaluate(`({
          open: document.getElementById('settings-confirm-dialog')?.open,
          focused: document.activeElement === document.querySelector('[name=root_path_0]'),
        })`), { open: false, focused: true });
        await page.close();
        pages.splice(pages.indexOf(page), 1);

        // ---------- network failure then retry succeeds ---------------------
        ({ page } = await newPage());
        await setValue(page, 'input[name="max_preview_value"]', '27');
        await submit(page, 'save');
        await openDialog(page);
        await page.send('Network.enable');
        await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('offline save shows the connection error in the dialog', await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent === '无法连接设置服务，请检查服务是否仍在运行后重试。'", 4000), true);
        const offlineState = await dialogState(page);
        t.eq('offline failure re-enables the dialog controls', [offlineState.open, offlineState.confirmDisabled, offlineState.cancelDisabled, offlineState.busy], [true, false, false, null]);
        await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('retry after reconnecting succeeds', await waitToast(page), true);
        t.eq('retry closes the dialog and persists the value', [await page.evaluate("document.getElementById('settings-confirm-dialog')?.open"), (await readSettings()).includes('max_preview = "27M"')], [false, true]);
        await waitToastGone(page);

        await page.close();
        pages.splice(pages.indexOf(page), 1);

        // ---------- save and restart with changes, then no-change restart -----
        const restartSession = await newPage();
        page = restartSession.page;
        const oldLink = restartSession.link;
        await setValue(page, 'input[name="max_preview_value"]', '29');
        await submit(page, 'restart');
        await openDialog(page);
        t.eq('restart with edits asks to confirm save and restart', await page.evaluate("document.getElementById('settings-confirm-confirm').textContent"), '确认保存并重启');
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('restart invalidates the old link and shows the ended page', await waitFor(page, "document.querySelector('.settings-session-ended')?.textContent.includes('设置链接已失效')", 6000), true);
        t.eq('restarted server answers again', await waitHttp(`${server.url}/`, 10000), true);
        t.eq('restart applied the saved preview value', (await readSettings()).includes('max_preview = "29M"'), true);
        const rootApplied = await waitUntil(async () => (await fetch(`${server.url}/small.txt`)).status === 404, { timeout: 10000, interval: 120 });
        t.eq('restart applied the saved root', rootApplied, true);
        // The old settings process exits with the restart; a revoked link then
        // either answers 404 or refuses the connection. Both mean it is unusable.
        const oldLinkResult = await fetch(oldLink, { redirect: 'manual' }).catch(() => null);
        t.eq('old link is revoked after restart', oldLinkResult === null || oldLinkResult.status === 404, true, oldLinkResult ? `status ${oldLinkResult.status}` : 'connection refused');
        await page.close();
        pages.splice(pages.indexOf(page), 1);

        // no-change restart: direct submit from a fresh page, no dialog
        const noChangeRestart = await newPage();
        page = noChangeRestart.page;
        await page.evaluate(`sessionStorage.removeItem('__dialogEverOpened');
          new MutationObserver(() => { if (document.getElementById('settings-confirm-dialog')?.open) sessionStorage.setItem('__dialogEverOpened', '1'); })
            .observe(document.getElementById('settings-confirm-dialog'), { attributes: true, attributeFilter: ['open'] });`);
        await submit(page, 'restart');
        t.eq('no-change restart skips the dialog and ends the session', await waitFor(page, "document.querySelector('.settings-session-ended') !== null", 6000), true);
        t.eq('no-change restart never opened the confirmation', await page.evaluate("sessionStorage.getItem('__dialogEverOpened')"), null);
        await waitHttp(`${server.url}/`, 10000);
        await page.close();
        pages.splice(pages.indexOf(page), 1);

        // ---------- concurrent saves with the same revision -------------------
        const link2 = newSettingsLink(server);
        const origin = new URL(link2).origin;
        const clean2 = cleanUrl(origin);
        const opened = await openSettingsLink(link2);
        const html = (await fetchText(clean2, { headers: { cookie: opened.cookie } })).text;
        const baseValues = formValues(html);
        const post = (value) => postJson(clean2, opened.cookie, { ...baseValues, action: 'save', max_preview_value: value });
        const [left, right] = await Promise.all([post('31'), post('32')]);
        const statuses = [left.status, right.status].sort((a, b) => a - b);
        t.eq('concurrent saves serialize to one success and one 409', statuses, [200, 409]);
        const winner = left.status === 200 ? left : right;
        const loser = left.status === 409 ? left : right;
        t.includes('the losing concurrent save explains the revision conflict', loser.body.error, '配置已被其他实例修改');
        const winnerValue = winner === left ? '31M' : '32M';
        t.eq('concurrent saves keep the winner value on disk', (await readSettings()).includes(`max_preview = "${winnerValue}"`), true);
      } finally {
        for (const open of pages) await open.close().catch(() => {});
      }
    });
  },
};
