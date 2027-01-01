import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  decodeEntities,
  fetchText,
  formValues,
  openGroup,
  openPage,
  openRunSession,
  postForm,
  postJson,
  realpath,
  setValue,
  waitUntil,
  waitFor,
  waitMounted,
} from './_page-helpers.mjs';

const CONNECTION_KEYS = [
  'max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency',
  'search_concurrency', 'package_concurrency', 'task_queue_limit', 'task_wait_timeout_secs',
];
const LIMIT_KEYS = [
  'archive_max_bytes', 'archive_max_bytes_value', 'archive_max_bytes_unit',
  'archive_max_extracted_bytes', 'archive_max_extracted_bytes_value', 'archive_max_extracted_bytes_unit',
  'archive_max_entries', 'archive_max_entry_bytes', 'archive_max_entry_bytes_value', 'archive_max_entry_bytes_unit',
  'archive_cache_bytes', 'archive_cache_bytes_value', 'archive_cache_bytes_unit',
  'folder_zip_max_bytes', 'folder_zip_max_bytes_value', 'folder_zip_max_bytes_unit',
  'format_max_output_bytes', 'format_max_output_bytes_value', 'format_max_output_bytes_unit',
  'format_max_concurrency',
  ...CONNECTION_KEYS,
];

async function focusOut(page, selector) {
  return page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`);
}

async function errorState(page, name) {
  return page.evaluate(`(() => {
    const field = document.querySelector('[name="${name}"]');
    const error = document.getElementById('settings-error-${name}');
    return {
      invalid: field?.getAttribute('aria-invalid') ?? null,
      errorHidden: error ? error.hidden : null,
      errorText: error?.textContent || '',
      focused: document.activeElement === field,
    };
  })()`);
}

async function hostState(page) {
  return page.evaluate(`(() => {
    const custom = document.querySelector('[data-host-custom]');
    const host = document.querySelector('input[name="host"]');
    const radio = document.querySelector('input[name="host_choice"]:checked');
    const error = document.getElementById('settings-error-host');
    return {
      radio: radio?.value ?? null,
      host: host?.value ?? null,
      customHidden: custom ? custom.hidden : null,
      customDisplay: custom ? getComputedStyle(custom).display : null,
      focused: document.activeElement === host,
      errorText: error?.textContent || '',
      errorHidden: error ? error.hidden : null,
      invalid: host?.getAttribute('aria-invalid') ?? null,
    };
  })()`);
}

async function holdPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

export const set07 = {
  id: 'SET-07',
  title: '设置表单解析与两端字段校验',
  async run(t, ctx) {
    const root = await realpath(ctx.fixtureRoot);
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-07', noSettings: true }, async (server) => {
      // ================= browser: client-side field validation ==============
      const link = (await openRunSession(server)).link;
      const page = await openPage(ctx.browser, link);
      try {
        t.eq('browser settings island mounts', [await waitMounted(page), await page.evaluate('window.__miradorIslands.errors.length')], [true, 0]);
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '服务').open = true`);
        // input validates only once a field is already marked invalid; blur always validates.
        await setValue(page, 'input[name="port"]', 'abc');
        t.eq('input on a pristine field does not show an error yet', await page.evaluate("document.getElementById('settings-error-port') === null && document.querySelector('[name=port]').getAttribute('aria-invalid') === null"), true);
        await focusOut(page, 'input[name="port"]');
        t.eq('blur validates an invalid port', await errorState(page, 'port'), {
          invalid: 'true', errorHidden: false, errorText: '监听端口必须是 1–65535 的整数', focused: false,
        });
        await setValue(page, 'input[name="port"]', String(server.port));
        t.eq('input clears the error after the field was marked invalid', await errorState(page, 'port'), {
          invalid: 'false', errorHidden: true, errorText: '', focused: false,
        });

        // host radio control: initial preset, custom reveal/focus, empty error,
        // confirmation summary, saved custom host after reload, and switching back.
        const clickHostRadio = (value) => page.evaluate(`document.querySelector('input[name="host_choice"][value="${value}"]').click()`);
        t.eq('host starts on the local preset with the custom input hidden', await hostState(page), {
          radio: '127.0.0.1', host: '127.0.0.1', customHidden: true, customDisplay: 'none', focused: false,
          errorText: '', errorHidden: null, invalid: null,
        });
        await clickHostRadio('custom');
        t.eq('choosing custom reveals an empty focused host input', await hostState(page), {
          radio: 'custom', host: '', customHidden: false, customDisplay: 'block', focused: true,
          errorText: '', errorHidden: null, invalid: null,
        });
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('empty custom host blocks save inside the form', await hostState(page), {
          radio: 'custom', host: '', customHidden: false, customDisplay: 'block', focused: true,
          errorText: '监听地址不能为空', errorHidden: false, invalid: 'true',
        });
        t.eq('empty custom host keeps the confirm dialog closed', await page.evaluate("document.getElementById('settings-confirm-dialog')?.open === true"), false);
        await setValue(page, 'input[name="host"]', '192.168.1.20');
        t.eq('typing a custom host clears its field error', await hostState(page), {
          radio: 'custom', host: '192.168.1.20', customHidden: false, customDisplay: 'block', focused: true,
          errorText: '', errorHidden: true, invalid: 'false',
        });
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('custom host opens the confirmation dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        const customSummary = await page.evaluate("document.getElementById('settings-confirm-changes-list')?.innerText || ''");
        t.eq('confirmation lists the custom host as one 监听范围 change', [customSummary.includes('监听范围'), customSummary.includes('自定义地址（192.168.1.20）')], [true, true]);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('confirming the custom host closes the dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === false", 5000), true);
        t.eq('custom host save is written to settings.toml', await waitUntil(async () => (await readFile(server.settingsPath, 'utf8')).includes('host = "192.168.1.20"')), true);
        await page.reload();
        await waitMounted(page);
        await openGroup(page, '服务');
        t.eq('reloading the settings page restores the custom radio and input value', await hostState(page), {
          radio: 'custom', host: '192.168.1.20', customHidden: false, customDisplay: 'block', focused: false,
          errorText: '', errorHidden: null, invalid: null,
        });
        await clickHostRadio('0.0.0.0');
        t.eq('choosing open access hides the custom input and fills its preset', await hostState(page), {
          radio: '0.0.0.0', host: '0.0.0.0', customHidden: true, customDisplay: 'none', focused: false,
          errorText: '', errorHidden: null, invalid: null,
        });
        await clickHostRadio('custom');
        t.eq('switching back to custom clears the preset value and focuses the input', await hostState(page), {
          radio: 'custom', host: '', customHidden: false, customDisplay: 'block', focused: true,
          errorText: '', errorHidden: null, invalid: null,
        });
        await clickHostRadio('127.0.0.1');
        // Hiding the focused custom input makes Chrome blur it, and the blur
        // (focusout) validation writes aria-invalid="false". Poll for that
        // settled state instead of racing the browser's focus change: under
        // load the blur can land before this assertion, otherwise after it.
        await waitFor(page, "document.activeElement !== document.querySelector('input[name=\"host\"]')", 2000);
        t.eq('choosing local again restores the preset value', await hostState(page), {
          radio: '127.0.0.1', host: '127.0.0.1', customHidden: true, customDisplay: 'none', focused: false,
          errorText: '', errorHidden: null, invalid: 'false',
        });
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('switching back to local opens the confirmation dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        const localSummary = await page.evaluate("document.getElementById('settings-confirm-changes-list')?.innerText || ''");
        t.eq('confirmation shows the local preset value', localSummary.includes('仅本机（127.0.0.1）'), true);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('confirming the local preset closes the dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === false", 5000), true);
        t.eq('switching back to local is written to settings.toml', await waitUntil(async () => (await readFile(server.settingsPath, 'utf8')).includes('host = "127.0.0.1"')), true);

        // size value/unit sync, zero policy and required/format errors.
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '资源限制').open = true`);
        await setValue(page, 'input[name="archive_max_bytes_value"]', '0');
        await focusOut(page, 'input[name="archive_max_bytes_value"]');
        t.eq('zero resource limit is rejected inline', await errorState(page, 'archive_max_bytes_value'), {
          invalid: 'true', errorHidden: false, errorText: '压缩包最大体积必须大于 0', focused: false,
        });
        t.eq('size value sync writes the hidden base field', await page.evaluate("document.querySelector('input[name=archive_max_bytes]').value"), '0');
        await setValue(page, 'input[name="archive_max_bytes_value"]', '250');
        await focusOut(page, 'input[name="archive_max_bytes_value"]');
        t.eq('valid size clears the error and syncs the unit', await page.evaluate(`({ error: document.getElementById('settings-error-archive_max_bytes_value')?.hidden, base: document.querySelector('input[name=archive_max_bytes]').value })`), { error: true, base: '250M' });
        await setValue(page, 'select[name="archive_max_bytes_unit"]', 'K', 'change');
        t.eq('changing the unit resyncs the hidden base field', await page.evaluate("document.querySelector('input[name=archive_max_bytes]').value"), '250K');
        await page.evaluate(`(() => { const i = document.querySelector('input[name="max_preview_value"]'); i.value='0'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`);
        t.eq('max preview allows zero', await page.evaluate("document.getElementById('settings-error-max_preview_value')?.hidden ?? true"), true);
        await setValue(page, 'input[name="max_preview_value"]', 'abc');
        await focusOut(page, 'input[name="max_preview_value"]');
        t.eq('max preview rejects non-numeric text', (await errorState(page, 'max_preview_value')).errorText, '预览上限必须是 0 或正整数');
        await setValue(page, 'input[name="max_preview_value"]', '');
        await focusOut(page, 'input[name="max_preview_value"]');
        t.eq('max preview rejects an empty value', (await errorState(page, 'max_preview_value')).errorText, '预览上限不能为空');
        await setValue(page, 'input[name="max_preview_value"]', '20');
        await setValue(page, 'select[name="max_preview_unit"]', 'M', 'change');
        await setValue(page, 'input[name="archive_max_bytes_value"]', '200');
        await setValue(page, 'select[name="archive_max_bytes_unit"]', 'M', 'change');
        await focusOut(page, 'input[name="archive_max_bytes_value"]');

        // submit validates all, expands the containing group and focuses the first invalid field.
        await page.evaluate(`(() => {
          const group = [...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '资源限制');
          group.open = false;
          const input = document.querySelector('input[name="archive_max_entries"]');
          input.value = '0';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('button[value="save"]').click();
        })()`);
        t.eq('submit blocks on the first invalid field', await waitFor(page, "document.querySelector('[name=archive_max_entries]')?.getAttribute('aria-invalid') === 'true'", 2000), true);
        t.eq('submit reveals the collapsed error group and focuses the field', await page.evaluate(`(() => ({
          dialogOpen: document.getElementById('settings-confirm-dialog')?.open,
          groupOpen: document.querySelector('[name=archive_max_entries]').closest('details').open,
          focused: document.activeElement === document.querySelector('[name=archive_max_entries]'),
          error: document.getElementById('settings-error-archive_max_entries')?.textContent,
        }))()`), { dialogOpen: false, groupOpen: true, focused: true, error: '压缩包最多条目数必须大于 0' });
        await setValue(page, 'input[name="archive_max_entries"]', '20000');
        await focusOut(page, 'input[name="archive_max_entries"]');

        // connection and concurrency limits: the client shows the same copy as
        // the server (1–4294967295 for positive fields, 0–4294967295 for queue/wait).
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '连接与并发').open = true`);
        const connectionOriginals = await page.evaluate(`(() => {
          const names = ['max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency', 'search_concurrency', 'package_concurrency', 'task_queue_limit', 'task_wait_timeout_secs'];
          return Object.fromEntries(names.map((name) => [name, document.querySelector('input[name="' + name + '"]').value]));
        })()`);
        await setValue(page, 'input[name="max_connections"]', '0');
        await focusOut(page, 'input[name="max_connections"]');
        t.eq('zero max connections is rejected inline', await errorState(page, 'max_connections'), {
          invalid: 'true', errorHidden: false, errorText: '最大连接数必须是 1–4294967295 的整数', focused: false,
        });
        await setValue(page, 'input[name="max_connections"]', '4294967296');
        await focusOut(page, 'input[name="max_connections"]');
        t.eq('out-of-u32 max connections is rejected inline', (await errorState(page, 'max_connections')).errorText, '最大连接数必须是 1–4294967295 的整数');
        await setValue(page, 'input[name="max_connections"]', '');
        await focusOut(page, 'input[name="max_connections"]');
        t.eq('empty max connections is rejected inline', (await errorState(page, 'max_connections')).errorText, '最大连接数不能为空');
        await setValue(page, 'input[name="max_connections"]', connectionOriginals.max_connections);
        await focusOut(page, 'input[name="max_connections"]');
        t.eq('a valid max connections clears the inline error', (await errorState(page, 'max_connections')).invalid, 'false');
        await setValue(page, 'input[name="connection_read_timeout_secs"]', 'abc');
        await focusOut(page, 'input[name="connection_read_timeout_secs"]');
        t.eq('read timeout keeps the seconds suffix in its range copy', (await errorState(page, 'connection_read_timeout_secs')).errorText, '连接读超时必须是 1–4294967295 的整数（秒）');
        await setValue(page, 'input[name="connection_read_timeout_secs"]', connectionOriginals.connection_read_timeout_secs);
        await focusOut(page, 'input[name="connection_read_timeout_secs"]');
        await setValue(page, 'input[name="task_queue_limit"]', '0');
        await focusOut(page, 'input[name="task_queue_limit"]');
        t.eq('queue limit accepts zero', await page.evaluate("document.getElementById('settings-error-task_queue_limit')?.hidden ?? true"), true);
        await setValue(page, 'input[name="task_wait_timeout_secs"]', '-1');
        await focusOut(page, 'input[name="task_wait_timeout_secs"]');
        t.eq('negative wait time is rejected with the zero-based range', (await errorState(page, 'task_wait_timeout_secs')).errorText, '最长排队等待必须是 0–4294967295 的整数（秒）');
        await setValue(page, 'input[name="task_wait_timeout_secs"]', connectionOriginals.task_wait_timeout_secs);
        await focusOut(page, 'input[name="task_wait_timeout_secs"]');
        await setValue(page, 'input[name="task_queue_limit"]', connectionOriginals.task_queue_limit);
        await focusOut(page, 'input[name="task_queue_limit"]');

        // Removed second-origin fields are absent from the browser form.
        t.eq('removed html_port and safe fields are not rendered', await page.evaluate("Boolean(document.querySelector('[name=html_port], [name=safe], [name=trusted], [name=security_level]'))"), false);
        t.eq('removed search fields are not rendered', await page.evaluate("Boolean(document.querySelector('[name=no_search], [name=search_scan_files], [name=search_scan_time_ms], [name=search_max_groups], [name=search_max_hits], [name=search_hits_per_file]'))"), false);

        // TLS path absolute syntax differs between client (Windows drive accepted) and Unix server.
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === 'TLS 与诊断').open = true`);
        await setValue(page, 'input[name="tls_cert_path"]', 'C:\\certs\\cert.pem');
        await focusOut(page, 'input[name="tls_cert_path"]');
        t.eq('client accepts a Windows drive TLS path', await page.evaluate("document.querySelector('[name=tls_cert_path]').getAttribute('aria-invalid') === 'false' || document.querySelector('[name=tls_cert_path]').getAttribute('aria-invalid') === null"), true);
        await setValue(page, 'input[name="tls_key_path"]', 'certs/key.pem');
        await focusOut(page, 'input[name="tls_key_path"]');
        t.eq('client rejects a relative TLS key path', await errorState(page, 'tls_key_path'), {
          invalid: 'true', errorHidden: false, errorText: 'TLS 路径必须是服务器上的绝对路径', focused: false,
        });
        await setValue(page, 'input[name="tls_key_path"]', '/tmp/set-07-key.pem');
        await focusOut(page, 'input[name="tls_key_path"]');
        t.eq('absolute TLS key clears the client error', (await errorState(page, 'tls_key_path')).invalid, 'false');
        await page.evaluate("document.querySelector('button[value=\"save\"]').click()");
        t.eq('TLS path edits open the confirmation dialog', await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === true", 3000), true);
        await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
        t.eq('server rejects the Windows drive path on Unix', await waitFor(page, "document.getElementById('settings-confirm-error')?.textContent?.includes('TLS 证书路径必须是服务器上的绝对路径')", 4000), true);
        t.eq('server TLS error stays in the dialog with field linkage', await page.evaluate(`(() => ({
          open: document.getElementById('settings-confirm-dialog')?.open,
          fieldError: document.getElementById('settings-error-tls_cert_path')?.textContent,
          invalid: document.querySelector('[name=tls_cert_path]').getAttribute('aria-invalid'),
          gotoHidden: document.getElementById('settings-confirm-goto')?.hidden,
          gotoText: document.getElementById('settings-confirm-goto')?.textContent,
          groupOpen: document.querySelector('[name=tls_cert_path]').closest('details').open,
        }))()`), {
          open: true,
          fieldError: 'TLS 证书路径必须是服务器上的绝对路径',
          invalid: 'true',
          gotoHidden: false,
          gotoText: '定位到「TLS 证书」',
          groupOpen: true,
        });
        await page.evaluate("document.getElementById('settings-confirm-goto').click()");
        t.eq('goto closes the dialog and focuses the TLS field', await page.evaluate(`({
          open: document.getElementById('settings-confirm-dialog')?.open,
          focused: document.activeElement === document.querySelector('[name=tls_cert_path]'),
        })`), { open: false, focused: true });
        await setValue(page, 'input[name="tls_cert_path"]', '');
        await focusOut(page, 'input[name="tls_cert_path"]');
        await setValue(page, 'input[name="tls_key_path"]', '');
        await focusOut(page, 'input[name="tls_key_path"]');
        t.eq('TLS error clears when paths return to empty', await page.evaluate("document.getElementById('settings-error-tls_cert_path')?.hidden && document.getElementById('settings-error-tls_key_path')?.hidden"), true);
      } finally {
        await page.close();
      }

      // ================= HTTP: real binary form parsing =====================
      const session = await openRunSession(server);
      const clean = session.clean;
      let html = (await fetchText(clean, { headers: { cookie: session.cookie } })).text;
      let values = formValues(html);
      const defaultBaseline = JSON.parse(decodeEntities(/id="settings-unit-baseline" value="([^"]*)"/.exec(html)?.[1] || '{}'));
      const post = (overrides, remove = []) => {
        const payload = { ...values, action: 'save', ...overrides };
        for (const key of remove) delete payload[key];
        return postJson(clean, session.cookie, payload);
      };
      const refresh = async () => {
        html = (await fetchText(clean, { headers: { cookie: session.cookie } })).text;
        values = formValues(html);
      };
      const settingsPath = server.settingsPath;
      const readSettings = () => readFile(settingsPath, 'utf8').catch(() => '');
      const before = await readSettings();
      const invalidCases = [
        [{ root_path_0: join(ctx.fixtureTempDir, 'missing-root') }, /root_path_0$/, '根目录不存在或无法访问'],
        [{ root_path_0: '' }, /root_path_0$/, '根目录不能为空'],
        [{ host: '' }, /host$/, '监听地址不能为空，也不能包含空白字符'],
        [{ host: '127.0.0.1 bad' }, /host$/, '监听地址不能为空，也不能包含空白字符'],
        [{ host: 'no-such-host.invalid' }, /host$/, '监听地址无法解析：no-such-host.invalid'],
        [{ port: 'abc' }, /port$/, '监听端口必须是 1–65535 的整数'],
        [{ port: '70000' }, /port$/, '监听端口必须是 1–65535 的整数'],
        [{ port: '0' }, /port$/, '监听端口必须是 1–65535 的整数'],
        [{ max_preview_value: '25Msdhjsad' }, /max_preview_value$/, '--max-preview 必须是 0 或正整数'],
        [{ max_preview_value: '' }, /max_preview_value$/, '--max-preview 不能为空'],
        [{ max_preview_unit: 'T' }, /max_preview_value$/, '单位必须是 B/K/M/G'],
        [{ export_max_bytes_value: '12X' }, /export_max_bytes_value$/, '--export-max-bytes 必须是 0 或正整数'],
        [{ export_max_pages: 'abc' }, /export_max_pages$/, '导出最大页数必须是整数'],
        [{ export_max_depth: '' }, /export_max_depth$/, '导出最大深度必须是整数'],
        [{ archive_max_depth: '6' }, /archive_max_depth$/, '压缩包最大嵌套深度必须是 1–5 的整数'],
        [{ archive_max_depth: '0' }, /archive_max_depth$/, '压缩包最大嵌套深度必须是 1–5 的整数'],
        [{ archive_max_bytes_value: '0' }, /archive_max_bytes_value$/, '压缩包最大体积上限必须大于 0'],
        [{ archive_max_bytes_value: '12X' }, /archive_max_bytes_value$/, '--archive-max-bytes 必须是 0 或正整数'],
        [{ archive_max_extracted_bytes_value: '0' }, /archive_max_extracted_bytes_value$/, '压缩包解压后总量上限必须大于 0'],
        [{ archive_max_entry_bytes_value: '0' }, /archive_max_entry_bytes_value$/, '压缩包单条目大小上限必须大于 0'],
        [{ archive_cache_bytes_value: '0' }, /archive_cache_bytes_value$/, '压缩包解压缓存上限必须大于 0'],
        [{ folder_zip_max_bytes_value: '0' }, /folder_zip_max_bytes_value$/, '文件夹打包临时 zip 上限必须大于 0'],
        [{ format_max_output_bytes_value: '0' }, /format_max_output_bytes_value$/, '格式化输出上限必须大于 0'],
        [{ format_max_concurrency: '0' }, /format_max_concurrency$/, '格式化并发数必须大于 0'],
        [{ format_max_concurrency: '17' }, /format_max_concurrency$/, '格式化并发数不能超过 16'],
        [{ archive_max_entries: '0' }, /archive_max_entries$/, '压缩包最多条目数必须大于 0'],
        [{ max_connections: '0' }, /max_connections$/, '最大连接数必须是 1–4294967295 的整数'],
        [{ max_connections: '' }, /max_connections$/, '最大连接数不能为空'],
        [{ max_connections: '4294967296' }, /max_connections$/, '最大连接数必须是 1–4294967295 的整数'],
        [{ connection_read_timeout_secs: '0' }, /connection_read_timeout_secs$/, '连接读超时必须是 1–4294967295 的整数（秒）'],
        [{ connection_read_timeout_secs: '' }, /connection_read_timeout_secs$/, '连接读超时不能为空'],
        [{ archive_extract_concurrency: '0' }, /archive_extract_concurrency$/, '压缩包解压并发必须是 1–4294967295 的整数'],
        [{ search_concurrency: '0' }, /search_concurrency$/, '搜索并发必须是 1–4294967295 的整数'],
        [{ package_concurrency: '0' }, /package_concurrency$/, '打包与离线导出并发必须是 1–4294967295 的整数'],
        [{ task_queue_limit: '4294967296' }, /task_queue_limit$/, '重任务等待队列必须是 0–4294967295 的整数'],
        [{ task_wait_timeout_secs: '-1' }, /task_wait_timeout_secs$/, '最长排队等待必须是 0–4294967295 的整数（秒）'],
        [{ task_wait_timeout_secs: '' }, /task_wait_timeout_secs$/, '最长排队等待不能为空'],
      ];
      for (const [override, fieldPattern, message] of invalidCases) {
        const result = await post(override);
        const fieldMatches = fieldPattern.test(result.body?.field || '');
        t.eq(`invalid ${Object.keys(override)[0]}=${JSON.stringify(Object.values(override)[0])} reports its field`, [result.status, fieldMatches, (result.body?.error || '').includes(message)], [400, true, true]);
      }
      const plainBad = await postForm(clean, session.cookie, { ...values, action: 'save', max_connections: '0' }, { accept: 'text/html' });
      const plainBadHtml = await plainBad.text();
      t.eq('plain form connection error re-renders 400 with the field mapping', [plainBad.status, plainBadHtml.includes('data-confirm-field="max_connections"'), plainBadHtml.includes('id="settings-confirm-error" role="alert">最大连接数必须是 1–4294967295 的整数</p>')], [400, true, true]);
      // The fixture's nested `sub/alt.md` is a real file used as the
      // "root path points at a file" case.
      const filePath = join(ctx.fixtureRoot, 'sub', 'alt.md');
      const fileRoot = await post({ root_path_0: filePath });
      t.eq('root pointing at a file is rejected', [fileRoot.status, fileRoot.body.field, fileRoot.body.error.includes('根目录不是目录')], [400, 'root_path_0', true]);
      t.eq('invalid posts leave settings.toml untouched', await readSettings(), before);

      // valid structured size fields, then old flat fields, then _value precedence
      const structured = await post({ max_preview_value: '20', max_preview_unit: 'm', export_max_bytes_value: '0', export_max_bytes_unit: 'G' });
      t.eq('structured size fields parse to canonical values', [structured.status, (await readSettings()).includes('max_preview = "20M"'), (await readSettings()).includes('export_max_bytes = "0"')], [200, true, true]);
      await refresh();
      const flat = await post({ max_preview: '11K', export_max_bytes: '50M' }, ['max_preview_value', 'max_preview_unit', 'export_max_bytes_value', 'export_max_bytes_unit']);
      t.eq('legacy flat size fields still parse', [flat.status, (await readSettings()).includes('max_preview = "11K"'), (await readSettings()).includes('export_max_bytes = "50M"')], [200, true, true]);
      await refresh();
      const precedence = await post({ max_preview: '99M', max_preview_value: '12', max_preview_unit: 'K' });
      t.eq('structured fields win when both forms are present', [precedence.status, (await readSettings()).includes('max_preview = "12K"')], [200, true]);
      await refresh();

      // resource limits, export fields and archive nesting depth
      const limits = await post({
        archive_max_bytes_value: '150', archive_max_bytes_unit: 'M',
        archive_max_extracted_bytes_value: '2', archive_max_extracted_bytes_unit: 'G',
        archive_max_entries: '1234', archive_max_entry_bytes_value: '50', archive_max_entry_bytes_unit: 'M',
        archive_cache_bytes_value: '3', archive_cache_bytes_unit: 'G',
        folder_zip_max_bytes_value: '128', folder_zip_max_bytes_unit: 'M',
        format_max_output_bytes_value: '16', format_max_output_bytes_unit: 'M',
        format_max_concurrency: '3', archive_max_depth: '3',
        max_connections: '17', connection_read_timeout_secs: '9',
        archive_extract_concurrency: '5', search_concurrency: '6', package_concurrency: '2',
        task_queue_limit: '0', task_wait_timeout_secs: '0',
      });
      const limitsText = await readSettings();
      t.eq('resource limit overrides persist to settings.toml', [
        limits.status,
        limitsText.includes('archive_max_bytes = "150M"'),
        limitsText.includes('archive_max_extracted_bytes = "2G"'),
        limitsText.includes('archive_max_entries = 1234'),
        limitsText.includes('archive_max_entry_bytes = "50M"'),
        limitsText.includes('archive_cache_bytes = "3G"'),
        limitsText.includes('folder_zip_max_bytes = "128M"'),
        limitsText.includes('format_max_output_bytes = "16M"'),
        limitsText.includes('format_max_concurrency = 3'),
        limitsText.includes('archive_max_depth = 3'),
        limitsText.includes('max_connections = 17'),
        limitsText.includes('connection_read_timeout_secs = 9'),
        limitsText.includes('archive_extract_concurrency = 5'),
        limitsText.includes('search_concurrency = 6'),
        limitsText.includes('package_concurrency = 2'),
        limitsText.includes('task_queue_limit = 0'),
        limitsText.includes('task_wait_timeout_secs = 0'),
      ], [200, ...Array(16).fill(true)]);
      t.eq('removed search keys are never written back', ['no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file'].filter((key) => limitsText.includes(`${key} = `)), []);
      await refresh();
      const partial = await post({}, [...LIMIT_KEYS, 'archive_max_depth']);
      const partialText = await readSettings();
      t.eq('partial payloads fall back to built-in defaults', [
        partial.status,
        partialText.includes('archive_max_bytes = "200M"'),
        partialText.includes('format_max_output_bytes = "32M"'),
        partialText.includes('format_max_concurrency = 2'),
        partialText.includes('archive_max_depth = 2'),
      ], [200, true, true, true, true]);
      t.eq('partial payloads restore the built-in connection defaults', CONNECTION_KEYS.every((key) => defaultBaseline[key] !== undefined && partialText.includes(`${key} = ${defaultBaseline[key]}`)), true, CONNECTION_KEYS.map((key) => `${key}:${defaultBaseline[key]}`).join(','));
      await refresh();

      // Removed second-origin/search fields submitted by an old form or script
      // are ignored by the server and never written back.
      const removed = await post({
        html_port: '9101',
        safe: 'true',
        trusted: 'true',
        security_level: '2',
        no_search: 'true',
        search_scan_files: '999',
        search_scan_time_ms: '1234',
        search_max_groups: '9',
        search_max_hits: '99',
        search_hits_per_file: '10',
      });
      const removedText = await readSettings();
      t.eq('removed form fields are ignored and never written back', [
        removed.status,
        removed.body?.ok,
        ['html_port', 'safe', 'trusted', 'security_level', 'no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file']
          .filter((key) => removedText.includes(`${key} = `)),
      ], [200, true, []]);
      await refresh();

      // plugin switches: absence means disabled, checked means enabled, core skipped.
      const pluginsDisabled = await post({ 'plugin:format-prettier': undefined }, []);
      const disabledToml = await readSettings();
      t.eq('unchecked plugin persists as disabled', [pluginsDisabled.status, disabledToml.includes('format-prettier = false')], [200, true]);
      t.eq('only formatter switches are persisted; core and removed feature keys stay absent', [
        disabledToml.includes('ext-'),
        disabledToml.includes('core-fs'),
        disabledToml.includes('format-prettier = false'),
      ], [false, false, true]);
      await refresh();
      const pluginsEnabled = await post({ 'plugin:format-prettier': 'on' });
      t.eq('re-enabling a plugin removes its override', [pluginsEnabled.status, (await readSettings()).includes('format-prettier = false')], [200, false]);
      await refresh();

      // listen preflight: occupied main port rejected.
      const busyMain = await holdPort();
      try {
        const occupied = await post({ port: String(busyMain.port), host: '127.0.0.1' });
        t.eq('occupied listening port is rejected with field mapping', [occupied.status, occupied.body.field, occupied.body.error], [400, 'port', `无法监听 127.0.0.1:${busyMain.port}，端口可能被占用`]);
      } finally {
        await busyMain.close();
      }
      await refresh();
    });
  },
};
