import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import {
  cleanUrl,
  decodeEntities,
  fetchText,
  formValues,
  newSettingsLink,
  openPage,
  openRunSession,
  postForm,
  postJson,
  realpath,
  waitMounted,
} from './_page-helpers.mjs';

const GROUPS = ['服务', '内容与预览', '导出', '资源限制', '连接与并发', 'TLS 与诊断', '插件与能力'];
const CONNECTION_KEYS = [
  'max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency',
  'search_concurrency', 'package_concurrency', 'task_queue_limit', 'task_wait_timeout_secs',
];
const ALLOWED_FIELDS = [
  'host', 'port', 'root_name_0', 'root_path_0', 'verbose',
  'max_preview', 'max_preview_value', 'max_preview_unit',
  'export_max_bytes', 'export_max_bytes_value', 'export_max_bytes_unit',
  'export_max_pages', 'export_max_depth', 'archive_max_depth',
  'archive_max_bytes', 'archive_max_bytes_value', 'archive_max_bytes_unit',
  'archive_max_extracted_bytes', 'archive_max_extracted_bytes_value', 'archive_max_extracted_bytes_unit',
  'archive_max_entries', 'archive_max_entry_bytes', 'archive_max_entry_bytes_value', 'archive_max_entry_bytes_unit',
  'archive_cache_bytes', 'archive_cache_bytes_value', 'archive_cache_bytes_unit',
  'folder_zip_max_bytes', 'folder_zip_max_bytes_value', 'folder_zip_max_bytes_unit',
  'format_max_output_bytes', 'format_max_output_bytes_value', 'format_max_output_bytes_unit',
  'format_max_concurrency',
  'max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency',
  'search_concurrency', 'package_concurrency', 'task_queue_limit', 'task_wait_timeout_secs',
  'tls_cert_path', 'tls_cert_file', 'tls_key_path', 'tls_key_file',
  'plugins_form', 'csrf', 'settings_revision', 'restart_code',
];
const FORBIDDEN_FIELDS = [
  'html_port', 'safe', 'trusted', 'security_level', 'formatter_path_biome', 'format_max_upload_bytes',
  'port_tries', 'settings_port', 'profile_name', 'plugins_revision', 'trust_revision',
  'settings_port', 'formatter_file_biome',
  'no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file',
];

function formFieldNames(html) {
  const names = new Set();
  for (const match of html.matchAll(/<input\b[^>]*\bname="([^"]+)"/g)) names.add(decodeEntities(match[1]));
  for (const match of html.matchAll(/<select\b[^>]*\bname="([^"]+)"/g)) names.add(decodeEntities(match[1]));
  return names;
}

export const set05 = {
  id: 'SET-05',
  title: '运行单元设置页字段与页面外壳',
  async run(t, ctx) {
    const root = await realpath(ctx.fixtureRoot);
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-05', noSettings: true }, async (server) => {
      const session = await openRunSession(server);
      const clean = session.clean;
      const cookie = session.cookie;
      const page = await fetchText(clean, { headers: { cookie } });
      const html = page.text;

      // --- route boundary and headers ----------------------------------------
      t.eq('main origin /settings with marker is 404', (await fetch(`${server.url}/settings?__mirador=settings`)).status, 404);
      t.eq('settings origin unmarked /settings is 404', (await fetch(`${new URL(clean).origin}/settings`)).status, 404);
      t.eq('settings origin rejects PUT on /settings', (await fetch(clean, { method: 'PUT' })).status, 405);
      t.eq('settings page GET is 200', page.status, 200);
      const csp = page.headers.get('content-security-policy') || '';
      const scriptSrc = /script-src ([^;]+)/.exec(csp)?.[1] || '';
      t.includes('page CSP wraps frame-ancestors none', csp, "default-src 'none'");
      t.includes('page CSP restricts frame ancestors', csp, "frame-ancestors 'none'");
      t.includes('page CSP uses a nonce script-src', csp, "script-src 'nonce-");
      t.excludes('page CSP has no script self', csp, "script-src 'self'");
      t.excludes('page CSP script-src has no unsafe-inline', scriptSrc, 'unsafe-inline');
      t.eq('page X-Frame-Options is DENY', page.headers.get('x-frame-options'), 'DENY');
      t.eq('page Referrer-Policy is same-origin', page.headers.get('referrer-policy'), 'same-origin');
      t.eq('page keeps no-store and nosniff', [page.headers.get('cache-control'), page.headers.get('x-content-type-options')], ['no-store', 'nosniff']);
      const head = await fetch(clean, { method: 'HEAD', headers: { cookie } });
      t.eq('HEAD page is 200 with an empty body', [head.status, (await head.text()).length], [200, 0]);
      t.eq('HEAD content-length matches the GET body bytes', Number(head.headers.get('content-length')), Buffer.byteLength(html));

      // --- shell, title, marker, no topbar -----------------------------------
      t.includes('title is 设置 · mirador', html, '<title>设置 · mirador</title>');
      t.includes('page is noindex', html, '<meta name="robots" content="noindex,nofollow">');
      t.includes('html starts in js standalone shell', html, 'class="settings-standalone-html js"');
      t.includes('body declares page=settings', html, 'data-page="settings"');
      t.includes('body islands list is only settings', html, 'data-islands="settings"');
      t.includes('heading is 设置', html, '<h1>设置</h1>');
      t.excludes('standalone page has no site topbar', html, 'class="topbar"');
      t.excludes('standalone page has no site shell', html, 'class="app"');
      t.excludes('standalone page has no external stylesheet', html, 'rel="stylesheet" href="http');
      t.excludes('standalone page has no external script', html, '<script src="http');
      t.eq('settings island script is embedded and marked', /\/_assets\/app\.js\?__mirador=asset&v=[0-9a-f]+/.test(html), true);

      // --- seven collapsed groups and nested plugin groups --------------------
      const groupTitles = [...html.matchAll(/<details class="settings-group settings-disclosure[^"]*"[^>]*>[\s\S]*?<span class="settings-summary-title">([^<]+)<\/span>/g)].map((match) => match[1]);
      t.eq('seven collapsible settings groups in order', groupTitles, GROUPS);
      t.eq('settings groups start collapsed', [...html.matchAll(/<details class="settings-group settings-disclosure[^"]*"[^>]*\bopen\b/g)].length, 0);
      const summaries = [...html.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/g)].map((match) => match[1]);
      t.eq('no help tooltip trigger sits in a group summary', summaries.some((summary) => summary.includes('data-tip')), false);
      const pluginGroupTitles = [...html.matchAll(/<span class="plugin-group-title">([^<]+)<\/span>/g)].map((match) => match[1]);
      t.eq('plugins panel has only the core and formatter plugin groups in order', pluginGroupTitles, ['核心能力', '格式化器']);
      t.eq('plugins panel has no removed content/ui plugin groups', ['内容与预览', '界面与工具'].filter((title) => pluginGroupTitles.includes(title)), []);
      t.eq('core plugin group lists six locked cards', (html.match(/class="plugin-card is-core"/g) || []).length, 6);
      t.eq('plugins panel has no removed ext feature cards', html.includes('data-plugin-id="ext-'), false);
      t.eq('nested plugin groups start collapsed', [...html.matchAll(/<details class="plugin-group"[^>]*\bopen\b/g)].length, 0);
      t.includes('plugins summary carries the core/formatter subtitle', html, '<span class="settings-summary-desc">核心能力与可选格式化器</span>');
      t.includes('resource limits explains positive-only values', html, '数值必须大于 0，0 不表示不限制');
      t.includes('export subgroup', html, '导出最大页数');
      t.includes('connection group explains the restart requirement once', html, '连接数、读超时与重任务并发；修改后需保存并重启生效');
      t.includes('connection group has the connection protection subgroup', html, '<h3 class="settings-subgroup">连接保护</h3>');
      t.includes('connection group has the heavy-task subgroup', html, '<h3 class="settings-subgroup">重任务并发</h3>');
      t.excludes('connection group has no per-IP field', html, 'per_ip');
      for (const [label, key] of [
        ['最大连接数', 'max_connections'],
        ['连接读超时（秒）', 'connection_read_timeout_secs'],
        ['压缩包解压并发', 'archive_extract_concurrency'],
        ['搜索并发', 'search_concurrency'],
        ['打包与离线导出并发', 'package_concurrency'],
        ['重任务等待队列', 'task_queue_limit'],
        ['最长排队等待（秒）', 'task_wait_timeout_secs'],
      ]) {
        t.includes(`connection field label ${label} has no inline range`, html, `<span>${label}<button type="button" class="field-help-trigger" data-help-trigger="${key}"`);
        t.excludes(`connection field ${key} label omits the storage range`, html, `<span>${label}（1–`);
        t.excludes(`connection field ${key} label omits the u32 maximum`, html, `<span>${label}（0–`);
      }
      t.excludes('resource limits has no search subgroup heading', html, '<h3 class="settings-subgroup">搜索</h3>');
      t.excludes('resource limits has no search scan fields', html, '搜索单批最多扫描文件数');
      t.excludes('resource limits has no search help panel', html, 'settings-help-search_scan_files');
      t.includes('service summary describes listening address, port and root', html, '监听地址、端口与根目录');
      t.excludes('service summary has no HTML second origin', html, '监听地址、端口、HTML 第二 origin 与根目录');
      t.includes('content summary describes preview and archive depth', html, '预览上限与压缩包嵌套深度</span>');
      t.excludes('content summary has no safe mode or search', html, '安全模式、预览上限、压缩包嵌套深度与搜索');
      t.excludes('content group has no search toggle', html, 'name="no_search"');

      // --- field coverage and exclusions -------------------------------------
      const names = formFieldNames(html);
      const missing = ALLOWED_FIELDS.filter((name) => !names.has(name));
      t.eq('all run-unit fields are rendered', missing, []);
      const forbidden = FORBIDDEN_FIELDS.filter((name) => names.has(name));
      t.eq('run-unit page omits global/trust/unsupported fields', forbidden, []);
      t.eq('run-unit page has no global upload limit', html.includes('format_max_upload_bytes'), false);
      t.eq('run-unit page has no Trust editor', html.includes('settings-trust-list'), false);
      t.eq('run-unit page has no plugin provider block', html.includes('插件提供者'), false);
      t.eq('run-unit page has no formatter path controls', /name="formatter_path_/.test(html), false);
      const formatterCards = (html.match(/class="plugin-card fmt-card/g) || []).length;
      const formatterToggles = (html.match(/class="plugin-toggle"/g) || []).length;
      t.eq('run-unit page keeps one switch per formatter card', formatterCards > 0 && formatterToggles === formatterCards, true);
      t.eq('run-unit formatter switches include both built-in Prettier cards', [html.includes('name="plugin:format-prettier"'), html.includes('name="plugin:format-prettier-java"')], [true, true]);
      t.eq('core plugins are listed without switches', html.includes('plugin:core-fs'), false);

      // --- metadata manifest consumed by client validation -------------------
      const manifestAttr = /<input[^>]*id="settings-field-metadata"[^>]*value="([^"]*)"/.exec(html)?.[1] || '';
      const manifest = manifestAttr ? JSON.parse(decodeEntities(manifestAttr)) : { fields: {}, patterns: {} };
      t.eq('run-unit page embeds the settings field metadata manifest', [manifest.version, manifest.platform], [1, process.platform === 'win32' ? 'windows' : 'unix']);
      const metaFields = manifest.fields || {};
      const controlExclusions = ['tls_cert_file', 'tls_key_file', 'plugins_form', 'csrf', 'settings_revision', 'restart_code'];
      t.eq('run-unit metadata omits the global upload limit', 'format_max_upload_bytes' in metaFields, false);
      t.eq('run-unit metadata covers every rendered value field', ALLOWED_FIELDS.filter((name) => !/_(value|unit)$/.test(name) && !name.startsWith('root_') && !controlExclusions.includes(name) && !metaFields[name]), []);
      t.eq('metadata carries message styles instead of client field tables', ['host', 'port', 'max_preview', 'archive_max_entries', 'format_max_concurrency', 'max_connections', 'task_queue_limit', 'export_max_pages', 'tls_cert_path'].map((name) => metaFields[name]?.messageStyle), ['host', 'range', 'size', 'positive', 'bounded', 'range', 'range', 'non_negative', 'path']);
      t.eq('metadata labels match the visible field labels', ['host', 'port', 'max_preview', 'tls_cert_path'].map((name) => metaFields[name]?.label), ['监听地址', '监听端口', '预览上限', 'TLS 证书路径']);
      t.eq('metadata marks the eight size pairs', Object.entries(metaFields).filter(([, meta]) => meta.sizePair).map(([name]) => name).sort(), ['archive_cache_bytes', 'archive_max_bytes', 'archive_max_entry_bytes', 'archive_max_extracted_bytes', 'export_max_bytes', 'folder_zip_max_bytes', 'format_max_output_bytes', 'max_preview']);
      t.eq('metadata marks TLS paths absolute and not required', ['tls_cert_path', 'tls_key_path'].map((name) => [metaFields[name]?.validation, metaFields[name]?.required, metaFields[name]?.messageStyle]), [['absolute_path', false, 'path'], ['absolute_path', false, 'path']]);
      t.eq('run-unit metadata has root patterns but no formatter pattern', [Boolean(manifest.patterns?.['root_rows']), Boolean(manifest.patterns?.['root_name_*']), Boolean(manifest.patterns?.['root_path_*']), 'formatter_path_*' in (manifest.patterns || {})], [true, true, true, false]);

      // --- buttons, form wiring, TLS absence ----------------------------------
      t.includes('form posts multipart to the clean route', html, '<form class="settings-form" method="post" enctype="multipart/form-data" action="/settings?__mirador=settings">');
      t.eq('save and save-and-restart buttons are present', [...html.matchAll(/<button class="action[^"]*" type="submit" name="action" value="(save|restart)">([^<]+)<\/button>/g)].map((m) => [m[1], m[2]]), [['save', '保存'], ['restart', '保存并重启']]);
      t.eq('csrf and settings revision hidden inputs are present', Boolean(formValues(html).csrf) && Boolean(formValues(html).settings_revision), true);
      t.eq('TLS helper does not offer clear when TLS is unconfigured', html.includes('name="tls_clear"'), false);
      t.excludes('TLS section omits the listener status line', html, '当前监听');
      t.includes('TLS section keeps path pickers', html, 'name="tls_cert_file"');

      // --- instance card, runtime card and baseline echo ----------------------
      const values = formValues(html);
      t.includes('instance card is present', html, 'id="settings-config-banner"');
      t.includes('instance card names the unit', html, 'id="settings-unit-name">set-05<');
      t.includes('instance card shows the config dir', html, `id="settings-config-path"`);
      t.includes('instance card shares config paths', html, '共享配置');
      t.includes('instance card has a plugins path copy button', html, 'data-copy-config="#settings-plugins-path"');
      t.excludes('instance card has no trust path copy button', html, 'data-copy-config="#settings-trust-path"');
      t.excludes('instance card has no Trust row', html, 'Trust 与安全级别');
      t.excludes('runtime card has no HTML second origin row', html, 'settings-running-html-port');
      t.includes('runtime card is present', html, 'id="settings-runtime-banner"');
      t.includes('runtime card shows the live status', html, 'id="settings-running-status">运行中<');
      t.excludes('runtime card has no listening port row', html, 'settings-running-main-port');
      t.includes('runtime card shows the root', html, `id="settings-running-root"`);
      t.eq('running page echoes the live code for restart targeting', Boolean(formValues(html).restart_code), true);
      t.eq('runtime card has no pending section before a save', html.includes('已保存待重启'), false);
      t.eq('initial form values echo the running instance', {
        host: values.host, port: values.port,
        rootName: values.root_name_0, rootPath: values.root_path_0,
        maxValue: values.max_preview_value, maxUnit: values.max_preview_unit,
        maxBase: values.max_preview, exportValue: values.export_max_bytes_value, exportUnit: values.export_max_bytes_unit,
        exportPages: values.export_max_pages, exportDepth: values.export_max_depth,
        archiveDepth: values.archive_max_depth, archiveBytes: values.archive_max_bytes_value,
        formatConcurrency: values.format_max_concurrency,
      }, {
        host: '127.0.0.1', port: String(server.port), rootName: 'default', rootPath: root,
        maxValue: '20', maxUnit: 'M', maxBase: '20M', exportValue: '50', exportUnit: 'M',
        exportPages: '200', exportDepth: '16', archiveDepth: '2', archiveBytes: '200',
        formatConcurrency: '2',
      });
      const baseline = JSON.parse(decodeEntities(/id="settings-unit-baseline" value="([^"]*)"/.exec(html)?.[1] || '{}'));
      for (const key of CONNECTION_KEYS) {
        t.eq(`${key} initial value matches its baseline`, values[key], baseline[key]);
        t.eq(`${key} initial value is a plain non-negative integer`, /^[0-9]+$/.test(values[key] || ''), true, `${key}=${values[key]}`);
      }
      for (const key of ['max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency', 'search_concurrency', 'package_concurrency']) {
        t.eq(`${key} default is positive`, Number(values[key]) >= 1, true, `${key}=${values[key]}`);
      }
      t.eq('baseline JSON covers defaults without the root list', {
        host: baseline.host, port: baseline.port,
        max_preview: baseline.max_preview, archive_max_bytes: baseline.archive_max_bytes,
      }, { host: '127.0.0.1', port: String(server.port), max_preview: '20M', archive_max_bytes: '200M' });
      t.eq('flat baseline has no legacy single root key', 'root' in baseline, false);
      const rootsBaseline = JSON.parse(decodeEntities(/id="settings-roots-baseline" value="([^"]*)"/.exec(html)?.[1] || '[]'));
      t.eq('root-list baseline keeps name, path and order', rootsBaseline, [{ name: 'default', path: root }]);
      t.eq('baseline JSON omits removed safe/html_port keys', ['safe', 'html_port'].filter((key) => key in baseline), []);
      t.eq('baseline JSON omits removed search keys', ['no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file'].filter((key) => key in baseline), []);

      // --- plain save flash, JSON save without page flash ----------------------
      const plainSave = await postForm(clean, cookie, { ...values, action: 'save' }, { accept: 'text/html' });
      t.eq('plain form save redirects with 303', [plainSave.status, plainSave.headers.get('location')], [303, '/settings?__mirador=settings']);
      const flashPage = await fetchText(clean, { headers: { cookie } });
      t.includes('one-shot flash shows the saved notice', flashPage.text, 'id="settings-saved-status" role="status">设置已保存。');
      const flashSettings = await readFile(server.settingsPath, 'utf8');
      t.eq('saved settings.toml has no removed keys', [
        'html_port', 'safe', 'trusted', 'security_level',
        'no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file',
      ].filter((key) => flashSettings.includes(`${key} = `)), []);
      const noFlashPage = await fetchText(clean, { headers: { cookie } });
      t.eq('flash is consumed by the next page load', noFlashPage.text.includes('设置已保存。'), false);
      const jsonSave = await postJson(clean, cookie, { ...formValues(noFlashPage.text), action: 'save' });
      t.eq('JSON save returns ok/save/redirect and a revision', [jsonSave.status, jsonSave.body.ok, jsonSave.body.action, jsonSave.body.redirect, typeof jsonSave.body.settings_revision], [200, true, 'save', '/settings?__mirador=settings', 'string']);
      const afterJson = await fetchText(clean, { headers: { cookie } });
      t.eq('JSON save does not write a page flash', afterJson.text.includes('设置已保存。'), false);
      t.eq('JSON save updates the revision hidden value', formValues(afterJson.text).settings_revision, jsonSave.body.settings_revision);

      // --- HTML escaping on error re-render and custom host ---------------------
      const revBefore = formValues(afterJson.text).settings_revision;
      const settingsBefore = await readFile(server.settingsPath, 'utf8');
      const badRoot = `<script>alert("root")</script>`;
      const badRootSave = await postForm(clean, cookie, {
        ...formValues(afterJson.text), action: 'save', root_path_0: badRoot, max_preview_value: '33',
      }, { accept: 'text/html' });
      const badRootHtml = await badRootSave.text();
      t.eq('invalid root re-render answers 400', badRootSave.status, 400);
      t.excludes('escape: raw script never reappears', badRootHtml, `<script>alert("root")</script>`);
      t.includes('escape: root value is entity encoded', badRootHtml, '&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;');
      t.includes('escape: dialog error is entity encoded', badRootHtml, 'data-confirm-field="root_path_0"');
      t.includes('error re-render preserves other edited fields', badRootHtml, 'name="max_preview_value" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="33"');
      t.includes('error re-render marks the dialog to reopen', badRootHtml, 'data-open-confirm="1" data-confirm-action="save" data-confirm-field="root_path_0"');
      t.includes('error re-render keeps the dialog message', badRootHtml, '根目录不存在或无法访问：&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;');
      t.includes('error re-render renders the row error below the row', badRootHtml, 'id="settings-error-root_path_0" role="alert"');
      t.includes('error re-render marks the row input invalid', badRootHtml, 'name="root_path_0" value="&lt;script&gt;alert(&quot;root&quot;)&lt;/script&gt;" placeholder="目录路径" aria-label="根目录路径" data-label="根目录" autocomplete="off" spellcheck="false" aria-invalid="true"');
      t.eq('failed save leaves settings.toml unchanged', await readFile(server.settingsPath, 'utf8'), settingsBefore);
      t.eq('form revision is still the same after failed save', formValues(badRootHtml).settings_revision, revBefore);
      const badHost = 'bad<script> host';
      const badHostSave = await postForm(clean, cookie, {
        ...formValues(badRootHtml), action: 'save', root_path_0: root, host: badHost,
      }, { accept: 'text/html' });
      const badHostHtml = await badHostSave.text();
      t.eq('invalid host re-render answers 400', badHostSave.status, 400);
      t.excludes('custom host raw script is escaped', badHostHtml, 'bad<script> host');
      t.includes('custom host input is escaped', badHostHtml, 'value="bad&lt;script&gt; host"');
      t.includes('custom host error is shown in the dialog', badHostHtml, '监听地址不能为空，也不能包含空白字符');
      t.includes('custom host stays selected in the radio', badHostHtml, 'name="host_choice" value="custom" checked');

      // --- session ended page --------------------------------------------------
      const ended = await fetchText(clean);
      t.eq('session-ended page is 404', ended.status, 404);
      t.includes('session-ended page keeps the standalone shell', ended.text, '<h1>设置</h1>');
      t.includes('session-ended page names the unit', ended.text, 'mirador settings-link set-05');
      t.excludes('session-ended page omits the form', ended.text, 'class="settings-form"');
    });

    // --- save-only root change: form echoes the saved root, no pending card ---
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-05-pending', noSettings: true }, async (server) => {
      const session = await openRunSession(server);
      const clean = session.clean;
      const cookie = session.cookie;
      const first = await fetchText(clean, { headers: { cookie } });
      const values = formValues(first.text);
      t.eq('page has no HTML second origin port input', ['html_port', 'safe'].filter((name) => name in values), []);

      const altPath = join(ctx.fixtureTempDir, 'set-05-alt-root');
      await mkdir(altPath, { recursive: true });
      const altRoot = await realpath(altPath);
      await writeFile(join(altRoot, 'only-alt.txt'), 'alt only\n');
      const changed = await postJson(clean, cookie, {
        ...values, action: 'save', root_path_0: altRoot,
      });
      t.eq('save-only root save succeeds', changed.status, 200);
      const pending = await fetchText(clean, { headers: { cookie } });
      t.excludes('save-only root change renders no saved-pending card', pending.text, '已保存待重启');
      t.excludes('save-only root change renders no saved root row', pending.text, 'settings-saved-root');
      t.excludes('save-only page has no saved main port row', pending.text, 'settings-saved-main-port');
      t.excludes('save-only page has no HTML second origin text', pending.text, 'HTML 第二 origin');
      const pendingRunningRoot = /id="settings-running-root"[^>]*title="([^"]*)"/.exec(pending.text)?.[1] || '';
      t.eq('runtime card keeps the live serving root after a save-only root change', pendingRunningRoot, await realpath(root));
      t.excludes('runtime card does not present the pending saved root as serving', pending.text, `id="settings-running-root" title="${altRoot}"`);
      t.eq('form fields echo the saved root', [formValues(pending.text).root_name_0, formValues(pending.text).root_path_0], ['default', altRoot]);
      t.eq('save-only does not switch the running main service', (await fetchText(`${server.url}/doc.md`)).status, 200);
      t.eq('save-only root is not served before restart', (await fetch(`${server.url}/only-alt.txt`)).status, 404);
    });

    // --- root path escaping in the runtime card ------------------------------
    const weirdPath = join(ctx.fixtureTempDir, 'weird & <root>');
    await mkdir(weirdPath, { recursive: true });
    const weirdRoot = await realpath(weirdPath);
    await writeFile(join(weirdRoot, 'doc.md'), '# weird\n');
    await withServer({ root: weirdRoot, unitName: 'set-05-weird', noSettings: true }, async (server) => {
      const session = await openRunSession(server);
      const page = await fetchText(session.clean, { headers: { cookie: session.cookie } });
      const runningRoot = /id="settings-running-root"[^>]*>([^<]*)</.exec(page.text)?.[1] || '';
      t.eq('runtime card escapes path characters', runningRoot, weirdRoot.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
      t.excludes('raw rpc path markup never appears', page.text, 'weird & <root>');
    });

    // --- typography hierarchy (18px titles / 14px content / 13px code / 12px helper) ---
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-05-type', noSettings: true }, async (server) => {
      const link = (await openRunSession(server)).link;
      const page = await openPage(ctx.browser, link);
      try {
        await waitMounted(page);
        await page.evaluate("document.querySelectorAll('details.settings-group').forEach((d) => { d.open = true; })");
        const sizes = await page.evaluate(`(() => {
          const px = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).fontSize : null; };
          const all = {};
          for (const el of document.querySelectorAll('body *')) {
            const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean).join(' ');
            if (!text) continue;
            const size = getComputedStyle(el).fontSize;
            all[size] = (all[size] || 0) + 1;
          }
          return {
            all: Object.keys(all).sort((a, b) => parseFloat(b) - parseFloat(a)),
            pageTitle: px('h1'),
            dialogTitle: px('#settings-confirm-title'),
            cardTitle: px('#settings-config-banner .settings-config-title'),
            runtimeTitle: px('#settings-runtime-banner .settings-config-title'),
            rowLabel: px('#settings-runtime-banner .settings-config-row dt'),
            unitName: px('#settings-unit-name'),
            rowPath: px('#settings-running-root'),
            summaryTitle: px('.settings-summary-title'),
            summaryDesc: px('.settings-summary-desc'),
            fieldLabel: px('.settings-field'),
            input: px('.settings-field input'),
            helpTrigger: px('.field-help-trigger'),
            helpBody: px('.field-help__meaning'),
            helpFactLabel: px('.field-help__facts dt'),
            helpFactValue: px('.field-help__facts dd'),
            pluginChip: px('.plugin-chip'),
            pluginId: px('.plugin-id'),
          };
        })()`);
        t.eq('settings typography computes only the 24/22/18/14/13/12 scale', sizes.all, ['24px', '22px', '18px', '14px', '13px', '12px']);
        t.eq('settings typography titles and card rows', {
          pageTitle: sizes.pageTitle, dialogTitle: sizes.dialogTitle,
          cardTitle: sizes.cardTitle, runtimeTitle: sizes.runtimeTitle, summaryTitle: sizes.summaryTitle,
          rowLabel: sizes.rowLabel, unitName: sizes.unitName, rowPath: sizes.rowPath,
        }, {
          pageTitle: '24px', dialogTitle: '22px',
          cardTitle: '18px', runtimeTitle: '18px', summaryTitle: '18px',
          rowLabel: '14px', unitName: '14px', rowPath: '13px',
        });
        t.eq('settings typography form, help and plugin sizes', {
          summaryDesc: sizes.summaryDesc, fieldLabel: sizes.fieldLabel, input: sizes.input,
          helpTrigger: sizes.helpTrigger, helpBody: sizes.helpBody,
          helpFactLabel: sizes.helpFactLabel, helpFactValue: sizes.helpFactValue,
          pluginChip: sizes.pluginChip, pluginId: sizes.pluginId,
        }, {
          summaryDesc: '12px', fieldLabel: '14px', input: '14px',
          helpTrigger: '12px', helpBody: '14px',
          helpFactLabel: '12px', helpFactValue: '14px',
          pluginChip: '12px', pluginId: '13px',
        });
      } finally {
        await page.close().catch(() => {});
      }
    });

  },
};
