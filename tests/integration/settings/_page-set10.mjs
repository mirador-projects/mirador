import { mkdir, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createSelfSignedCert, readRuntimeRecords, withServer } from '../../support/harness.mjs';
import {
  checkBox,
  fetchText,
  formValues,
  httpsRequest,
  newGlobalSettingsLink,
  newSettingsLink,
  openPage,
  openRunSession,
  openSettingsLink,
  postJson,
  realpath as real,
  setFileBytes,
  setValue,
  waitFor,
  waitMounted,
  waitToast,
  waitUntil,
} from './_page-helpers.mjs';

async function openTls(page) {
  return page.evaluate(`(() => {
    const group = [...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === 'TLS 与诊断');
    if (!group) return false;
    group.open = true;
    return true;
  })()`);
}

async function tlsPageState(page) {
  return page.evaluate(`(() => {
    const current = [...document.querySelectorAll('.settings-path')].map((el) => el.textContent).find((text) => text.includes('当前监听')) || '';
    const value = (name) => document.querySelector('[name="' + name + '"]')?.value ?? null;
    const disabled = (name) => Boolean(document.querySelector('[name="' + name + '"]')?.disabled);
    const pickerDisabled = (name) => Boolean(document.querySelector('[name="' + name + '"]')?.closest('.path-picker')?.classList.contains('is-disabled'));
    const pickerState = (name) => {
      const input = document.querySelector('[name="' + name + '"]');
      const picker = input?.closest('.path-picker');
      return {
        uploaded: Boolean(picker?.classList.contains('is-uploaded')),
        state: picker?.dataset.state || '',
        chip: picker?.querySelector('.path-picker-chip-label')?.textContent || '',
        action: picker?.querySelector('.path-picker-label')?.textContent || '',
        removeDisabled: Boolean(picker?.querySelector('.path-picker-remove')?.disabled),
        inputVisible: Boolean(input && input.getBoundingClientRect().width > 0),
      };
    };
    const clear = document.querySelector('[name="tls_clear"]');
    return {
      current,
      certPath: value('tls_cert_path'),
      keyPath: value('tls_key_path'),
      certPicker: pickerState('tls_cert_path'),
      keyPicker: pickerState('tls_key_path'),
      hasClear: Boolean(clear),
      clearChecked: Boolean(clear?.checked),
      clearHelp: Boolean(document.querySelector('[data-help-trigger="tls_clear"]')),
      clearLabel: clear?.closest('label')?.textContent?.trim() || '',
      certDisabled: disabled('tls_cert_path'),
      keyDisabled: disabled('tls_key_path'),
      certFileDisabled: disabled('tls_cert_file'),
      keyFileDisabled: disabled('tls_key_file'),
      certPickerDisabled: pickerDisabled('tls_cert_path'),
      keyPickerDisabled: pickerDisabled('tls_key_path'),
    };
  })()`);
}

async function waitToastGone(page) {
  return waitUntil(() => page.evaluate("document.getElementById('mirador-toast') === null"), { timeout: 3000, interval: 80 });
}

async function waitForFile(predicate, timeout = 5000) {
  return waitUntil(async () => {
    try { return await predicate(); } catch { return false; }
  }, { timeout, interval: 80 });
}

async function waitEnded(page, timeout = 6000) {
  return waitFor(page, "document.querySelector('.settings-session-ended') !== null || document.body.innerText.includes('设置链接已失效')", timeout);
}

export const set10 = {
  id: 'SET-10',
  title: 'TLS 配置编辑、证书上传与生效',
  ignoreCertificateErrors: true,
  async run(t, ctx) {
    const root = await real(ctx.fixtureRoot);
    const configPath = join(ctx.fixtureTempDir, 'set-10-config');
    await mkdir(configPath, { recursive: true });
    const configDir = await real(configPath);
    const certDirA = join(ctx.fixtureTempDir, 'set-10-cert-a');
    const certDirB = join(ctx.fixtureTempDir, 'set-10-cert-b');
    await mkdir(certDirA, { recursive: true });
    await mkdir(certDirB, { recursive: true });
    const pairA = createSelfSignedCert(certDirA);
    const pairB = createSelfSignedCert(certDirB);
    const certPemA = await readFile(pairA.cert, 'utf8');
    const keyPemA = await readFile(pairA.key, 'utf8');
    const instanceDir = join(configDir, 'instances', 'set-10');

    await withServer({
      root: ctx.fixtureRoot,
      unitName: 'set-10',
      noSettings: true,
      configDir,
    }, async (server) => {
      const settingsPath = join(instanceDir, 'settings.toml');
      const tlsDir = join(instanceDir, 'tls');
      const readSettings = () => readFile(settingsPath, 'utf8');
      const session = await openRunSession(server);
      const clean = session.clean;
      const cookie = session.cookie;
      const link = session.link;
      let values = formValues((await fetchText(clean, { headers: { cookie } })).text);
      const tlsFiles = async () => {
        try { return (await readdir(tlsDir)).sort(); } catch { return []; }
      };
      const postTls = (overrides, files = []) => postJson(clean, cookie, { ...values, action: 'save', ...overrides }, { files });
      const refresh = async () => {
        values = formValues((await fetchText(clean, { headers: { cookie } })).text);
      };

      // ---------- HTTP: TLS validation errors and temp cleanup --------------
      const settingsBeforeTls = await readSettings();
      const bigUpload = await postTls({}, [{ name: 'tls_cert_file', filename: 'big.pem', bytes: new Uint8Array(1024 * 1024 + 16), type: 'application/x-pem-file' }]);
      t.eq('TLS upload over 1 MB answers 413', [bigUpload.status, bigUpload.body.error], [413, 'TLS 文件不能超过 1 MB']);
      t.eq('oversized TLS upload writes no tls file', await tlsFiles(), []);
      const clearAndUpload = await postTls({ tls_clear: 'on' }, [{ name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemA, type: 'application/x-pem-file' }]);
      t.eq('clear and upload together is rejected', [clearAndUpload.status, clearAndUpload.body.error, clearAndUpload.body.field], [400, '不要同时选择 TLS 文件和移除配置', 'tls_cert_path']);
      const certOnly = await postTls({}, [{ name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemA, type: 'application/x-pem-file' }]);
      t.eq('uploading only a certificate fails pairing', [certOnly.status, certOnly.body.error, certOnly.body.field], [400, '启用 TLS 需要同时提供证书和私钥', 'tls_cert_path']);
      const keyOnly = await postTls({}, [{ name: 'tls_key_file', filename: 'key.pem', bytes: keyPemA, type: 'application/x-pem-file' }]);
      t.eq('uploading only a key fails pairing', [keyOnly.status, keyOnly.body.error, keyOnly.body.field], [400, '启用 TLS 需要同时提供证书和私钥', 'tls_cert_path']);
      const mismatch = await postTls({}, [
        { name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemA, type: 'application/x-pem-file' },
        { name: 'tls_key_file', filename: 'key.pem', bytes: await readFile(pairB.key, 'utf8'), type: 'application/x-pem-file' },
      ]);
      t.eq('mismatched cert/key pair is rejected with a TLS error', [mismatch.status, mismatch.body.error.includes('TLS 配置无效'), mismatch.body.field], [400, true, 'tls_cert_path']);
      t.eq('failed TLS uploads clean temp/final files and keep settings unchanged', [await tlsFiles(), await readSettings() === settingsBeforeTls], [[], true]);
      t.eq('manual non-absolute TLS paths are rejected by the server', (await postTls({ tls_cert_path: 'certs/cert.pem', tls_key_path: 'certs/key.pem' })).body.error, 'TLS 证书路径必须是服务器上的绝对路径');
      const certDual = await postTls({ tls_cert_path: pairA.cert }, [{ name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemA, type: 'application/x-pem-file' }]);
      t.eq('a new certificate path + file is rejected without writing anything', [certDual.status, certDual.body.error, certDual.body.field, await tlsFiles(), await readSettings() === settingsBeforeTls], [400, 'TLS 证书不能既填路径又上传文件，请刷新页面后重试。', 'tls_cert_path', [], true]);
      const keyDual = await postTls({ tls_key_path: pairA.key }, [{ name: 'tls_key_file', filename: 'key.pem', bytes: keyPemA, type: 'application/x-pem-file' }]);
      t.eq('a new key path + file is rejected without writing anything', [keyDual.status, keyDual.body.error, keyDual.body.field, await tlsFiles(), await readSettings() === settingsBeforeTls], [400, 'TLS 私钥不能既填路径又上传文件，请刷新页面后重试。', 'tls_key_path', [], true]);
      const certEcho = await postTls({ tls_cert_path: '' }, [{ name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemA, type: 'application/x-pem-file' }]);
      t.eq('uploading with an empty certificate path is still the plain upload path', [certEcho.status, certEcho.body.error], [400, '启用 TLS 需要同时提供证书和私钥']);

      // ---------- browser: unconfigured state, managed upload, save-only ----
      const page = await openPage(ctx.browser, link);
      let tlsPage = null;
      try {
        await waitMounted(page);
        await openTls(page);
        const state1 = await tlsPageState(page);
        t.eq('unconfigured TLS editor shows HTTP state and empty inputs', [state1.current, state1.certPath, state1.keyPath, state1.hasClear, state1.clearHelp], ['当前监听：HTTP。未配置 TLS。', '', '', false, false]);
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '内容与预览').open = true`);
        await setValue(page, 'input[name="max_preview_value"]', '21');
        await setFileBytes(page, 'input[name="tls_cert_file"]', 'cert.pem', 0, { text: certPemA, type: 'application/x-pem-file' });
        await setFileBytes(page, 'input[name="tls_key_file"]', 'key.pem', 0, { text: keyPemA, type: 'application/x-pem-file' });
        const selectedState = await page.evaluate(`(() => ({
          chips: [...document.querySelectorAll('#settings-page .path-picker-chip-label')].map((el) => el.textContent),
          actions: [...document.querySelectorAll('#settings-page .path-picker-label')].map((el) => el.textContent),
          states: [...document.querySelectorAll('#settings-page .path-picker')].map((el) => el.dataset.state),
          certPath: document.querySelector('[name="tls_cert_path"]').value,
          keyPath: document.querySelector('[name="tls_key_path"]').value,
          certInputVisible: document.querySelector('[name="tls_cert_path"]').getBoundingClientRect().width > 0,
          flags: Object.fromEntries([...document.querySelectorAll('details.settings-group')].map((group) => [group.querySelector('.settings-summary-title')?.textContent, group.querySelector('[data-summary-flags]')?.textContent || ''])),
        }))()`);
        t.eq('choosing files shows 已选 chips, 更换文件 actions and clears the path inputs', [
          selectedState.chips, selectedState.actions, selectedState.states, selectedState.certPath, selectedState.keyPath, selectedState.certInputVisible,
        ], [['已选：cert.pem', '已选：key.pem'], ['更换文件', '更换文件'], ['selected', 'selected'], '', '', false]);
        t.eq('the TLS summary counts each selected file as one change', selectedState.flags['TLS 与诊断'], '已修改 2 项');
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('TLS upload save opens the confirmation dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        const confirmText = await page.evaluate("document.getElementById('settings-confirm-changes-list').innerText");
        t.includes('confirmation lists the text edit', confirmText, '预览上限（max-preview）');
        const tlsConfirm = await page.evaluate(`(() => {
          const group = [...document.querySelectorAll('.settings-confirm-group')].find((item) => item.querySelector('.settings-confirm-group-title')?.textContent === 'TLS 与诊断');
          return {
            count: group?.querySelector('.settings-confirm-group-count')?.textContent || '',
            items: [...(group?.querySelectorAll('.settings-confirm-item') || [])].map((item) => [item.querySelector('.settings-confirm-field')?.textContent, item.querySelector('.settings-confirm-value')?.textContent]),
          };
        })()`);
        t.eq('confirmation lists each uploaded TLS file as one item with the new field labels', tlsConfirm, {
          count: '2 项',
          items: [['TLS 证书', '上传 cert.pem'], ['TLS 私钥', '上传 key.pem']],
        });
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('TLS upload save shows the success toast', await waitToast(page), true);
        t.eq('managed TLS files land in the instance tls directory', await waitForFile(async () => JSON.stringify(await tlsFiles()) === JSON.stringify(['cert.pem', 'key.pem'])), true);
        const managedCert = join(tlsDir, 'cert.pem');
        const managedKey = join(tlsDir, 'key.pem');
        const inPlace = await page.evaluate(`(() => ({
          certPath: document.querySelector('[name="tls_cert_path"]').value,
          keyPath: document.querySelector('[name="tls_key_path"]').value,
          certUploaded: document.querySelector('[name="tls_cert_path"]').dataset.uploaded || '',
          keyUploaded: document.querySelector('[name="tls_key_path"]').dataset.uploaded || '',
          states: [...document.querySelectorAll('#settings-page .path-picker')].map((el) => el.dataset.state),
          chips: [...document.querySelectorAll('#settings-page .path-picker-chip-label')].map((el) => el.textContent),
          actions: [...document.querySelectorAll('#settings-page .path-picker-label')].map((el) => el.textContent),
          certFile: document.querySelector('[name="tls_cert_file"]').files.length,
          keyFile: document.querySelector('[name="tls_key_file"]').files.length,
          flags: [...document.querySelectorAll('.settings-summary-flag')].map((el) => el.textContent),
        }))()`);
        t.eq('in-place save switches the TLS pickers to 已上传 and stores the managed paths', [
          inPlace.certPath, inPlace.keyPath, inPlace.certUploaded, inPlace.keyUploaded,
          inPlace.states, inPlace.chips, inPlace.actions, inPlace.certFile, inPlace.keyFile, inPlace.flags,
        ], [
          managedCert, managedKey, '1', '1', ['uploaded', 'uploaded'], ['已上传', '已上传'],
          ['更换文件', '更换文件'], 0, 0, [],
        ]);
        if (process.platform !== 'win32') {
          const modes = [await stat(join(tlsDir, 'cert.pem')), await stat(join(tlsDir, 'key.pem')), await stat(tlsDir)];
          t.eq('managed TLS files are private (0600, dir 0700)', modes.map((item) => item.mode & 0o777), [0o600, 0o600, 0o700]);
        }
        const managedToml = await readSettings();
        t.includes('settings.toml points at the managed cert', managedToml, `tls_cert = ${JSON.stringify(join(tlsDir, 'cert.pem'))}`);
        t.includes('settings.toml points at the managed key', managedToml, `tls_key = ${JSON.stringify(join(tlsDir, 'key.pem'))}`);
        t.eq('managed upload does not switch the running main service to TLS', (await fetch(`${server.url}/doc.md`, { redirect: 'manual' })).status, 200);
        const stillHttp = await fetch(`${server.url}/page.html`, { redirect: 'manual' });
        t.eq('HTML is served raw from the main origin on HTTP before restart', [stillHttp.status, (stillHttp.headers.get('content-type') || '').includes('text/html')], [200, true]);
        await waitToastGone(page);
        await page.reload();
        await waitMounted(page);
        await openTls(page);
        const state3 = await tlsPageState(page);
        t.eq('save-only TLS shows the pending HTTPS state and clear option', [state3.current, state3.hasClear, state3.clearHelp, state3.certPath, state3.keyPath], [
          '当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。', true, true, managedCert, managedKey,
        ]);
        t.eq('reloaded TLS editor renders the managed files as 已上传 with hidden managed paths', [
          state3.certPicker.uploaded, state3.keyPicker.uploaded, state3.certPicker.chip, state3.keyPicker.chip,
          state3.certPicker.action, state3.keyPicker.action, state3.certPicker.inputVisible, state3.keyPicker.inputVisible,
        ], [true, true, '已上传', '已上传', '更换文件', '更换文件', false, false]);
        t.eq('TLS section help trigger appears with the clear checkbox', state3.clearLabel.includes('移除 TLS 配置（改回 HTTP）'), true);

        // Saving again without edits submits directly and keeps the managed
        // paths (the hidden inputs still carry them).
        const beforeResave = await readSettings();
        await page.evaluate("window.__resaveDialogOpened = false; const dialog = document.getElementById('settings-confirm-dialog'); if (dialog) new MutationObserver(() => { if (dialog.open) window.__resaveDialogOpened = true; }).observe(dialog, { attributes: true, attributeFilter: ['open'] });");
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('re-saving uploaded TLS shows the success toast', await waitToast(page), true);
        t.eq('re-saving uploaded TLS submits directly without a confirmation', await page.evaluate('window.__resaveDialogOpened'), false);
        t.eq('re-saving uploaded TLS keeps the managed paths in settings.toml', await waitForFile(async () => (await readSettings()) === beforeResave), true);
        await waitToastGone(page);

        // ---------- manual pair, mixed upload + manual key, clear linkage -----
        await refresh();
        const manualB = await postTls({ tls_cert_path: pairB.cert, tls_key_path: pairB.key });
        t.eq('manual absolute cert/key pair saves', manualB.status, 200);
        t.eq('manual pair persists external paths', [(await readSettings()).includes(`tls_cert = ${JSON.stringify(pairB.cert)}`), (await readSettings()).includes(`tls_key = ${JSON.stringify(pairB.key)}`)], [true, true]);
        t.eq('switching to manual paths removes the previously managed files', await tlsFiles(), []);
        t.eq('switching to manual paths removes the empty managed tls directory', await readdir(instanceDir).then((names) => names.includes('tls')), false);
        await refresh();
        // Old-page echo: the current external cert path + a new upload replaces
        // that slot while the untouched external key path stays.
        const certPemB = await readFile(pairB.cert, 'utf8');
        const externalEcho = await postTls({ tls_cert_path: pairB.cert, tls_key_path: pairB.key }, [{ name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemB, type: 'application/x-pem-file' }]);
        t.eq('current external path + file treats the path as echo and uploads the cert', [externalEcho.status, externalEcho.body.uploaded], [200, { tls_cert_path: managedCert }]);
        t.eq('echo replacement stores the managed cert and keeps the external key', [(await readSettings()).includes(`tls_cert = ${JSON.stringify(managedCert)}`), (await readSettings()).includes(`tls_key = ${JSON.stringify(pairB.key)}`), await readFile(managedCert, 'utf8') === certPemB], [true, true, true]);
        await refresh();
        const mixed = await postTls({ tls_cert_path: '', tls_key_path: pairA.key }, [{ name: 'tls_cert_file', filename: 'cert.pem', bytes: certPemA, type: 'application/x-pem-file' }]);
        t.eq('mixed uploaded cert + manual key saves', mixed.status, 200);
        t.eq('mixed save reports only the uploaded cert in uploaded', mixed.body.uploaded, { tls_cert_path: managedCert });
        const mixedToml = await readSettings();
        t.includes('mixed save stores the managed cert path', mixedToml, `tls_cert = ${JSON.stringify(join(tlsDir, 'cert.pem'))}`);
        t.includes('mixed save keeps the external key path', mixedToml, `tls_key = ${JSON.stringify(pairA.key)}`);
        t.eq('mixed save writes the uploaded cert content', await readFile(join(tlsDir, 'cert.pem'), 'utf8'), certPemA);
        t.eq('mixed save leaves only the referenced managed cert', await tlsFiles(), ['cert.pem']);
        t.eq('mixed save leaves no temp files', (await tlsFiles()).filter((name) => name.endsWith('.tmp')), []);

        await page.reload();
        await waitMounted(page);
        await openTls(page);
        const mixedState = await tlsPageState(page);
        t.eq('mixed TLS still shows the pending HTTPS state', mixedState.current, '当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。');
        t.eq('mixed TLS renders the uploaded cert and the external key path side by side', [
          mixedState.certPicker.uploaded, mixedState.keyPicker.uploaded, mixedState.certPath, mixedState.keyPath,
          mixedState.certPicker.chip, mixedState.keyPicker.chip, mixedState.keyPicker.inputVisible,
        ], [true, false, managedCert, pairA.key, '已上传', '', true]);
        await checkBox(page, 'input[name="tls_clear"]', true);
        const disabled = await tlsPageState(page);
        t.eq('checking tls_clear disables all TLS path/file controls', [
          disabled.certDisabled, disabled.keyDisabled, disabled.certFileDisabled, disabled.keyFileDisabled,
          disabled.certPickerDisabled, disabled.keyPickerDisabled,
        ], [true, true, true, true, true, true]);
        t.eq('checking tls_clear also disables the picker remove buttons', [disabled.certPicker.removeDisabled, disabled.keyPicker.removeDisabled], [true, true]);
        await checkBox(page, 'input[name="tls_clear"]', false);
        const reenabled = await page.evaluate(`({
          certDisabled: document.querySelector('[name=tls_cert_path]').disabled,
          pickerDisabled: document.querySelector('[name=tls_cert_path]').closest('.path-picker').classList.contains('is-disabled'),
          certRemoveDisabled: document.querySelector('[aria-label="移除 TLS 证书"]').disabled,
          keyRemoveDisabled: document.querySelector('[aria-label="移除 TLS 私钥"]').disabled,
        })`);
        t.eq('unchecking tls_clear re-enables TLS controls and remove buttons', reenabled, { certDisabled: false, pickerDisabled: false, certRemoveDisabled: false, keyRemoveDisabled: false });
        // A pending replacement selected before ticking tls_clear must not be
        // listed: the clear checkbox is the only configured change.
        await setFileBytes(page, 'input[name="tls_cert_file"]', 'cert.pem', 0, { text: certPemA, type: 'application/x-pem-file' });
        t.eq('selecting a replacement cert marks the TLS section dirty', await page.evaluate("document.querySelector('[name=tls_cert_file]').closest('.path-picker').dataset.state"), 'selected');
        await checkBox(page, 'input[name="tls_clear"]', true);
        t.eq('tls_clear collapses the TLS summary to the single clear change', await page.evaluate(`(() => { const group = [...document.querySelectorAll('details.settings-group')].find((item) => item.querySelector('.settings-summary-title')?.textContent === 'TLS 与诊断'); return group?.querySelector('.settings-summary-flag')?.textContent || ''; })()`), '已修改 1 项');
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000);
        const clearConfirm = await page.evaluate(`(() => {
          const list = document.getElementById('settings-confirm-changes-list');
          return {
            text: list.innerText,
            desc: document.getElementById('settings-confirm-desc')?.textContent || '',
            groups: [...list.querySelectorAll('.settings-confirm-group')].map((group) => [group.querySelector('.settings-confirm-group-title')?.textContent, group.querySelector('.settings-confirm-group-count')?.textContent, [...group.querySelectorAll('.settings-confirm-item')].map((item) => [item.querySelector('.settings-confirm-field')?.textContent, item.querySelector('.settings-confirm-value')?.textContent])]),
          };
        })()`);
        t.eq('clear confirmation lists only the tls_clear checkbox, not the disabled upload', [clearConfirm.desc, clearConfirm.groups, clearConfirm.text.includes('上传 cert.pem')], [
          '共 1 项配置将写入运行单元配置，确认后立即保存。',
          [['TLS 与诊断', '1 项', [['移除 TLS 配置（改回 HTTP）', '开启']]]],
          false,
        ]);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('clear save shows the success toast', await waitToast(page), true);
        t.eq('clear save removes managed cert/key files and the tls directory', await waitForFile(async () => (await tlsFiles()).length === 0 && !(await readdir(instanceDir)).includes('tls')), true);
        t.eq('clear save clears tls fields from settings.toml', await waitForFile(async () => !(await readSettings()).includes('tls_')), true);
        t.eq('clear keeps external TLS files untouched', [await stat(pairA.cert).then(() => true).catch(() => false), await stat(pairA.key).then(() => true).catch(() => false)], [true, true]);
        await waitToastGone(page);
        await page.reload();
        await waitMounted(page);
        await openTls(page);
        const cleared = await tlsPageState(page);
        t.eq('after clearing, the editor returns to the unconfigured state', [cleared.current, cleared.hasClear, cleared.certPath, cleared.keyPath], ['当前监听：HTTP。未配置 TLS。', false, '', '']);

        // ---------- configure manual pairA and restart into HTTPS -------------
        await refresh();
        const manualA = await postTls({ tls_cert_path: pairA.cert, tls_key_path: pairA.key });
        t.eq('manual pairA saves before restart', manualA.status, 200);
        await page.reload();
        await waitMounted(page);
        await openTls(page);
        t.eq('editor shows the pending manual HTTPS switch', (await tlsPageState(page)).current, '当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。');
        await page.evaluate("document.querySelector('button[value=\"restart\"]').click()");
        t.eq('restart ends the old session', await waitEnded(page), true);
        const httpsUp = await waitUntil(async () => {
          try { const res = await httpsRequest(`https://127.0.0.1:${server.port}/doc.md`, { headers: { accept: 'text/html' } }); return res.status === 200; } catch { return false; }
        }, { timeout: 12000, interval: 120 });
        t.eq('restart switches the main origin to HTTPS', httpsUp, true);
        const plainRedirect = await fetch(`http://127.0.0.1:${server.port}/doc.md`, { redirect: 'manual' }).catch(() => null);
        t.eq('plain HTTP on the TLS port redirects to HTTPS', [plainRedirect?.status, plainRedirect?.headers.get('location')], [308, `https://127.0.0.1:${server.port}/doc.md`]);

        const tlsLink = newSettingsLink(server);
        t.eq('settings link stays loopback HTTP while the main origin is HTTPS', tlsLink.startsWith('http://127.0.0.1:'), true);
        const tlsOpened = await openSettingsLink(tlsLink);
        t.eq('HTTP settings link exchange answers 303', tlsOpened.status, 303);
        t.includes('HTTP settings cookie has no Secure even with a TLS main origin', tlsOpened.setCookie.includes('; Secure'), false);
        t.eq('HTTP settings cookie name prefix', /^mirador_settings_session_[0-9a-f]{12}=/.test(tlsOpened.cookie), true);
        const tlsClean = `${new URL(tlsLink).origin}/settings?__mirador=settings`;
        const tlsPageResponse = await fetchText(tlsClean, { headers: { cookie: tlsOpened.cookie } });
        t.eq('HTTP settings page loads', tlsPageResponse.status, 200);
        t.eq('HTTP settings page is the standalone shell', [tlsPageResponse.text.includes('data-islands="settings"'), tlsPageResponse.text.includes('class="topbar"')], [true, false]);
        tlsPage = await openPage(ctx.browser, tlsLink);
        await waitMounted(tlsPage);
        await openTls(tlsPage);
        const state2 = await tlsPageState(tlsPage);
        t.eq('HTTPS editor shows the live configured state', [state2.current, state2.certPath, state2.keyPath, state2.hasClear, state2.clearHelp], [
          `当前监听：HTTPS。已配置证书 ${pairA.cert}，私钥 ${pairA.key}。`, pairA.cert, pairA.key, true, true,
        ]);
        const docHttps = await httpsRequest(`https://127.0.0.1:${server.port}/doc.md`, { headers: { accept: 'text/html' } });
        t.eq('HTTPS settings session context still serves pages', docHttps.status, 200);

        // HTML stays on the single main origin after TLS is live.
        const mainHtml = await httpsRequest(`https://127.0.0.1:${server.port}/page.html`, { headers: { accept: 'text/html' } });
        t.eq('HTTPS main origin serves HTML raw with no second origin', [mainHtml.status, (mainHtml.headers['content-type'] || '').includes('text/html'), mainHtml.text.includes('main-origin-html')], [200, true, true]);

        // global settings stays HTTP even when run units use TLS
        const globalLink = newGlobalSettingsLink(server);
        t.eq('global settings link stays HTTP with TLS run units', globalLink.startsWith('http://'), true);
        const globalOpened = await openSettingsLink(globalLink);
        t.eq('global HTTP session opens without Secure', [globalOpened.status, globalOpened.setCookie.includes('Secure')], [303, false]);
        const globalPage = await fetchText(`${new URL(globalLink).origin}/settings?__mirador=settings`, { headers: { cookie: globalOpened.cookie } });
        t.eq('global settings page loads over HTTP', [globalPage.status, globalPage.text.includes('<title>全局设置 · mirador</title>')], [200, true]);

        // --from copies external TLS paths unchanged (page-visible boundary)
        await withServer({
          root: ctx.fixtureRoot,
          unitName: 'set-10-copy',
          configDir,
          noSettings: true,
          extraArgs: ['--from', 'set-10'],
        }, async (copy) => {
          const copyLink = newSettingsLink(copy);
          t.eq('--from copy keeps the loopback HTTP settings link', copyLink.startsWith('http://127.0.0.1:'), true);
          const copyOpened = await openSettingsLink(copyLink);
          const copyClean = `${new URL(copyLink).origin}/settings?__mirador=settings`;
          const copyPage = await fetchText(copyClean, { headers: { cookie: copyOpened.cookie } });
          const copyHtml = copyPage.text;
          t.eq('--from copy settings page loads over HTTP', copyPage.status, 200);
          t.includes('--from copy keeps the external certificate path', copyHtml, `value="${pairA.cert.replaceAll('&', '&amp;')}"`);
          t.includes('--from copy keeps the external key path', copyHtml, `value="${pairA.key.replaceAll('&', '&amp;')}"`);
          t.eq('--from copy does not duplicate external cert files into its own tls dir', await readdir(join(configDir, 'instances', 'set-10-copy', 'tls')).catch(() => []), []);
          t.includes('--from copy page shows the live HTTPS state', copyHtml, '当前监听：HTTPS。已配置证书');
        });

        // ---------- clear TLS while HTTPS is live, then restart back to HTTP --
        await page.close();
        await openTls(tlsPage);
        await checkBox(tlsPage, 'input[name="tls_clear"]', true);
        await tlsPage.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('clearing live TLS opens confirmation', await waitFor(tlsPage, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        await tlsPage.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('clearing live TLS shows the success toast', await waitToast(tlsPage), true);
        t.eq('clearing live TLS removes tls fields from settings.toml', await waitForFile(async () => !(await readSettings()).includes('tls_')), true);
        await waitToastGone(tlsPage);
        await tlsPage.reload();
        await waitMounted(tlsPage);
        await openTls(tlsPage);
        const pendingHttp = await tlsPageState(tlsPage);
        t.eq('live HTTPS page shows the pending removal state', [pendingHttp.current, pendingHttp.hasClear], ['当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。', false]);
        t.eq('HTTPS keeps serving until restart', (await httpsRequest(`https://127.0.0.1:${server.port}/doc.md`, { headers: { accept: 'text/html' } })).status, 200);
        const stillTlsLink = newSettingsLink(server);
        t.eq('new settings link stays loopback HTTP before restart', stillTlsLink.startsWith('http://127.0.0.1:'), true);
        const stillTlsOpened = await openSettingsLink(stillTlsLink);
        t.eq('settings link opens a non-Secure HTTP session before restart', [stillTlsOpened.status, stillTlsOpened.setCookie.includes('; Secure')], [303, false]);
        await tlsPage.close();

        // A fresh settings process takes the saved profile (TLS removed) as the
        // baseline while still reporting the live listener as HTTPS. Restarting
        // from this page therefore applies the removal instead of re-enabling TLS.
        const reseedPage = await openPage(ctx.browser, stillTlsLink);
        await waitMounted(reseedPage);
        await openTls(reseedPage);
        const reseeded = await tlsPageState(reseedPage);
        t.eq('a new settings process keeps the saved TLS removal pending', [
          reseeded.current, reseeded.certPath, reseeded.keyPath, reseeded.hasClear, reseeded.clearHelp,
        ], ['当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。', '', '', false, false]);
        const reseedBaseline = await reseedPage.evaluate("JSON.parse(document.getElementById('settings-unit-baseline').value)");
        t.eq('the pending-removal baseline carries no TLS values or uploaded markers', [
          reseedBaseline.tls_cert_path, reseedBaseline.tls_key_path,
          'tls_cert_path__uploaded' in reseedBaseline, 'tls_key_path__uploaded' in reseedBaseline,
        ], ['', '', false, false]);
        const codeBeforeReseedRestart = (await readRuntimeRecords(configDir)).find((record) => record.profile === 'set-10')?.code;
        await reseedPage.evaluate("document.querySelector('button[value=\"restart\"]').click()");
        t.eq('restart from the pending-removal page ends its session without a confirmation', await waitEnded(reseedPage), true);
        const reseedRestarted = await waitUntil(async () => {
          const records = await readRuntimeRecords(configDir);
          return records.some((record) => record.profile === 'set-10' && record.code && record.code !== codeBeforeReseedRestart);
        }, { timeout: 12000, interval: 150 });
        t.eq('restart from the pending-removal page registers a new runtime', reseedRestarted, true);
        const httpAgain = await waitUntil(async () => {
          try { const res = await fetch(`http://127.0.0.1:${server.port}/doc.md`, { redirect: 'manual' }); return res.status === 200; } catch { return false; }
        }, { timeout: 12000, interval: 120 });
        t.eq('restart from the pending-removal page switches the main origin back to HTTP', httpAgain, true);
        t.eq('restart from the pending-removal page writes no TLS fields back', await waitForFile(async () => {
          const text = await readSettings();
          return !text.includes('tls_cert =') && !text.includes('tls_key =');
        }), true);
        await reseedPage.close();

        // ---------- after the restart: settings return to plain HTTP ----------
        const httpLink = newSettingsLink(server);
        t.eq('settings link returns to HTTP after clearing TLS', httpLink.startsWith('http://'), true);
        const httpOpened = await openSettingsLink(httpLink);
        t.eq('HTTP session after clearing omits Secure and opens', [httpOpened.status, httpOpened.setCookie.includes('Secure')], [303, false]);
        const httpClean = `${new URL(httpLink).origin}/settings?__mirador=settings`;
        const httpPage = await fetchText(httpClean, { headers: { cookie: httpOpened.cookie } });
        t.eq('settings page shows the unconfigured HTTP state after restart', [httpPage.status, httpPage.text.includes('当前监听：HTTP。未配置 TLS。')], [200, true]);
        t.eq('settings page no longer offers tls_clear', httpPage.text.includes('name="tls_clear"'), false);
        t.eq('external TLS files remain after clearing configuration', [await stat(pairA.cert).then(() => true).catch(() => false), await stat(pairA.key).then(() => true).catch(() => false)], [true, true]);

        // ---------- re-establish HTTPS, then clear and restart from the same process -----
        const reconfigurePage = await openPage(ctx.browser, httpLink);
        await waitMounted(reconfigurePage);
        const reconfigureHtml = await fetchText(httpClean, { headers: { cookie: httpOpened.cookie } });
        const reconfigureValues = formValues(reconfigureHtml.text);
        const manualAgain = await postJson(httpClean, httpOpened.cookie, {
          ...reconfigureValues,
          action: 'save',
          tls_cert_path: pairA.cert,
          tls_key_path: pairA.key,
        });
        t.eq('manual pairA saves again for the same-process clear path', manualAgain.status, 200);
        await reconfigurePage.reload();
        await waitMounted(reconfigurePage);
        await openTls(reconfigurePage);
        t.eq('editor shows the pending manual HTTPS switch again', (await tlsPageState(reconfigurePage)).current, '当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。');
        await reconfigurePage.evaluate("document.querySelector('button[value=\"restart\"]').click()");
        t.eq('reconfiguration restart ends the old session', await waitEnded(reconfigurePage), true);
        const httpsAgain = await waitUntil(async () => {
          try { const res = await httpsRequest(`https://127.0.0.1:${server.port}/doc.md`, { headers: { accept: 'text/html' } }); return res.status === 200; } catch { return false; }
        }, { timeout: 12000, interval: 120 });
        t.eq('restart switches the main origin to HTTPS again', httpsAgain, true);
        await reconfigurePage.close();

        // ---------- normal flow: clear then restart from the same process -----
        const backLink = newSettingsLink(server);
        const backOpened = await openSettingsLink(backLink);
        t.eq('second HTTP settings session opens before clearing', [backOpened.status, backOpened.setCookie.includes('; Secure')], [303, false]);
        const backPage = await openPage(ctx.browser, backLink);
        await waitMounted(backPage);
        await openTls(backPage);
        t.eq('second HTTPS editor shows the configured state', (await tlsPageState(backPage)).current, `当前监听：HTTPS。已配置证书 ${pairA.cert}，私钥 ${pairA.key}。`);
        await checkBox(backPage, 'input[name="tls_clear"]', true);
        await backPage.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('second clear opens confirmation', await waitFor(backPage, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        await backPage.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('second clear shows the success toast', await waitToast(backPage), true);
        t.eq('second clear removes tls fields', await waitForFile(async () => !(await readSettings()).includes('tls_')), true);
        await waitToastGone(backPage);
        await backPage.reload();
        await waitMounted(backPage);
        await openTls(backPage);
        t.eq('pending removal is shown before restarting from the same process', (await tlsPageState(backPage)).current, '当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。');
        const codeBeforeHttpRestart = (await readRuntimeRecords(configDir)).find((record) => record.profile === 'set-10')?.code;
        await backPage.evaluate("document.querySelector('button[value=\"restart\"]').click()");
        t.eq('restart back to HTTP ends the old session', await waitEnded(backPage), true);
        const httpRestarted = await waitUntil(async () => {
          const records = await readRuntimeRecords(configDir);
          return records.some((record) => record.profile === 'set-10' && record.code && record.code !== codeBeforeHttpRestart);
        }, { timeout: 12000, interval: 150 });
        t.eq('HTTP restart registers a new runtime', httpRestarted, true);
        const httpBack = await waitUntil(async () => {
          try { const res = await fetch(`http://127.0.0.1:${server.port}/doc.md`, { redirect: 'manual' }); return res.status === 200; } catch { return false; }
        }, { timeout: 12000, interval: 120 });
        t.eq('restart applies the TLS removal and main origin is HTTP again', httpBack, true);
        t.eq('external TLS files remain after the same-process clear', [await stat(pairA.cert).then(() => true).catch(() => false), await stat(pairA.key).then(() => true).catch(() => false)], [true, true]);
        await backPage.close();
      } finally {
        await page.close().catch(() => {});
        if (tlsPage) await tlsPage.close().catch(() => {});
      }
    });
  },
};
