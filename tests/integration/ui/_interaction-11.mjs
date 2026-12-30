// UI-11: copy and information architecture across pages, overlays and settings.
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, withPage, fetchText, newSettingsLink } from '../../support/harness.mjs';
import { click, press } from './_interaction-common.mjs';

const NAV_HEADERS = { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const titleOf = (html) => /<title>([^<]*)<\/title>/.exec(html)?.[1] || '';

async function prepare(ctx) {
  await mkdir(join(ctx.fixtureRoot, 'empty', 'deep'), { recursive: true });
  await mkdir(join(ctx.fixtureRoot, 'shallow-empty'), { recursive: true });
  // The filtered state now only comes from entries whose metadata cannot be
  // read; a mode-0444 directory lists names but cannot stat its children.
  const filteredDir = join(ctx.fixtureRoot, 'filtered');
  await mkdir(filteredDir, { recursive: true });
  await writeFile(join(filteredDir, 'keep.md'), '# hidden\n');
  return filteredDir;
}

async function pageCopy(t, server, metadataRestricted) {
  const pages = [
    ['/doc.md', 'doc.md · mirador', '文案文档'],
    ['/src.rs', 'src.rs · 源码 · mirador', '文案源码页'],
    ['/', 'root · mirador', ''],
    ['/empty/deep/', 'deep · mirador', '此目录为空'],
    ...(metadataRestricted ? [['/filtered/', 'filtered · mirador', '目录内容未显示']] : []),
    ['/missing-page', '页面不存在 · mirador', '页面不存在'],
  ];
  for (const [path, title, heading] of pages) {
    const response = await fetchText(`${server.url}${path}`);
    const html = response.text;
    const lang = /<html[^>]*lang="([^"]*)"/.exec(html)?.[1];
    const trustFree = !html.includes('此目录尚未受信任') && !html.includes('仍要打开吗？') && !html.includes('安全模式') && !html.includes('信任模式');
    const lands = [lang === 'zh-CN', titleOf(html) === title, heading === '' || html.includes(heading), !html.includes('命中'), !html.includes('mirador settings-link'), !html.includes('mirador run'), !/data-islands="[^"]*\bsettings\b/.test(html), trustFree];
    t.eq(`copy and IA contract for ${path}`, lands, [true, true, true, true, true, true, true, true]);
  }
  if (!metadataRestricted) {
    t('filtered copy contract skipped (process can stat mode-0444 entries as root)', true);
  }
  const doc = (await fetchText(`${server.url}/doc.md`)).text;
  const actionLabels = [...doc.matchAll(/class="action[^"]*"[^>]*>[\s\S]*?<span>([^<]*)<\/span>/g)].map((match) => match[1]);
  t.eq('document island actions keep the fixed order and labels', actionLabels.slice(0, 7), ['搜索', '复制', '下载', '源码', '导出图片', '导出 PDF', '导出 HTML']);
  t.eq('document page keeps find controls but has no topbar search controls', [['search-open', 'search-pop', 'search-form'].some((id) => doc.includes(`id="${id}"`)), doc.includes('id="find-open"'), doc.includes('id="find-panel"')], [false, true, true]);
  t.includes('document metadata labels the encoding as 检测编码', doc, '检测编码：UTF-8');
  const metaChips = [...doc.matchAll(/class="island-meta-item[^"]*"[^>]*>([^<]*)</g)].map((match) => match[1].trim());
  t.eq('document metadata keeps the five chips', [metaChips.length, metaChips[0], metaChips.includes('UTF-8'), metaChips.some((chip) => /^\d+ 行$/.test(chip)), metaChips.some((chip) => /^\d{4}-\d{2}-\d{2} /.test(chip))], [5, 'Markdown', true, true, true]);
  const src = (await fetchText(`${server.url}/src.rs`)).text;
  t.eq('source page keeps its title suffix, actions and detection label', [titleOf(src), src.includes('aria-label="在文件中搜索"'), src.includes('aria-label="复制全文"'), src.includes('id="find-open"'), src.includes('检测编码：UTF-8'), src.includes('无内置格式化器')], ['src.rs · 源码 · mirador', true, true, true, true, false]);
  const dir = (await fetchText(`${server.url}/`)).text;
  // The topbar instance-info popover legitimately labels its current-directory
  // row 目录; group-copy checks only apply to the main directory content.
  const dirMain = /<main[^>]*>[\s\S]*<\/main>/.exec(dir)?.[0] || '';
  t.eq('directory page has no redundant 项目数/目录/文件 group copy', [dir.includes('项目数'), dir.includes('class="group-title"'), dirMain.includes('>目录<'), dirMain.includes('>文件<')], [false, false, false, false]);

  // Removed search route: plain 404 copy, never the old search result page.
  const removedSearch = await fetchText(`${server.url}/search?__mirador=search&q=关键词`);
  t.eq('removed search route renders the 404 page without search copy', [removedSearch.status, titleOf(removedSearch.text), removedSearch.text.includes('搜索 “关键词”'), removedSearch.text.includes('搜索文件名和内容'), removedSearch.text.includes('继续搜索'), removedSearch.text.includes('data-search-state')], [404, '页面不存在 · mirador', false, false, false, false]);

  // Archive notices: skipped entries (out-of-root links and special files) and nesting depth.
  const links = (await fetchText(`${server.url}/links.zip/`)).text;
  t.eq('archive notices cover skipped links/special files without a trust notice', [links.includes('已跳过部分条目'), links.includes('已跳过 4 个无法处理的文件（链接文件 1、特殊文件 3）；其余内容可正常预览。'), links.includes('链接文件已按信任模式处理'), links.includes('信任模式')], [true, true, false, false]);
  const nested = (await fetchText(`${server.url}/nested.zip/inner.zip/`)).text;
  t.eq('archive depth notice states the configured maximum and ordinary download fallback', [nested.includes('已达到最深嵌套层'), nested.includes('已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。')], [true, true]);

  // Archive unlock prompt copy.
  const unlock = (await fetchText(`${server.url}/encrypted.zip/`)).text;
  t.eq('archive unlock dialog keeps the fixed title, description, hint and actions', [titleOf(unlock), unlock.includes('压缩包已加密'), unlock.includes('的密码以继续预览。'), unlock.includes('密码只用于本次解锁，不会保存；刷新或重新进入时会再次询问。'), unlock.includes('解锁预览'), unlock.includes('>取消<')], ['需要密码 · mirador', true, true, true, true, true]);

  // Error title mapping for reachable statuses.
  const postRoot = await fetch(`${server.url}/`, { method: 'POST', headers: NAV_HEADERS });
  const postHtml = await postRoot.text();
  t.eq('405 error page uses the 请求无法处理 heading', [postRoot.status, titleOf(postHtml), postHtml.includes('<h1>请求无法处理</h1>')], [405, '请求无法处理 · mirador', true]);
  const forbidden = await fetchText(`${server.url}/..%2F..%2Fetc%2Fpasswd`);
  t.eq('403 error page uses the 无法访问 heading, .error-icon and both fallback actions', [forbidden.status, titleOf(forbidden.text), forbidden.text.includes('<h1>无法访问</h1>'), forbidden.text.includes('class="error-icon"'), forbidden.text.includes('trust-'), forbidden.text.includes('返回上一页'), forbidden.text.includes('返回首页')], [403, '无法访问 · mirador', true, true, false, true, true]);
}

async function browserCopy(t, ctx, server, metadataRestricted) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    // Directory listing has no redundant group copy or item count.
    await page.goto(`${server.url}/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
    const dirText = await page.evaluate(`document.body.innerText`);
    t.eq('directory visible text has no 项目数/目录/文件 grouping labels or old/command-line wording',
      [dirText.includes('项目数'), /\n目录\n/.test(dirText), /\n文件\n/.test(dirText), dirText.includes('真实编码'), dirText.includes('mirador settings-link'), dirText.includes('mirador run')],
      [false, false, false, false, false, false]);

    // Empty states visible copy: deep, shallow, filtered.
    await page.goto(`${server.url}/empty/deep/`);
    await page.waitFor(`document.querySelector('.empty-state') !== null`, 2500);
    const deep = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, desc: document.querySelector('.empty-desc')?.textContent, actions: Array.from(document.querySelectorAll('[data-empty-action]')).map((a) => a.textContent.trim()) })`);
    t.eq('deep empty state copy', [deep.state, deep.title, deep.desc, deep.actions], ['deep', '此目录为空', '暂无文件或子目录。', ['返回上一级', '返回首页']]);
    await page.goto(`${server.url}/shallow-empty/`);
    await page.waitFor(`document.querySelector('.empty-state') !== null`, 2500);
    const shallow = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, desc: document.querySelector('.empty-desc')?.textContent, actions: Array.from(document.querySelectorAll('[data-empty-action]')).map((a) => a.textContent.trim()) })`);
    t.eq('shallow empty state copy offers only the parent action', [shallow.state, shallow.title, shallow.desc, shallow.actions], ['shallow', '此目录为空', '暂无文件或子目录。', ['返回上一级']]);
    if (metadataRestricted) {
      await page.goto(`${server.url}/filtered/`);
      await page.waitFor(`document.querySelector('.empty-state') !== null`, 2500);
      const filtered = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, desc: document.querySelector('.empty-desc')?.textContent, chip: document.querySelector('.empty-chip')?.textContent.trim() })`);
      t.eq('filtered empty state copy reports the unreadable count', [filtered.state, filtered.title, filtered.desc, filtered.chip], ['filtered', '目录内容未显示', '暂无可显示的内容。', '1 项未显示']);
    } else {
      t('filtered browser copy skipped (process can stat mode-0444 entries as root)', true);
    }

    // Archive notices are visible through the native details summary.
    await page.goto(`${server.url}/links.zip/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('islandhead')`, 3000);
    await page.mustWaitFor(`document.querySelector('.archive-notices-trigger') !== null`, 2000, 'links archive notice trigger');
    await click(page, '.archive-notices-trigger');
    await page.mustWaitFor(`document.querySelector('.archive-notices')?.open === true`, 1500, 'links archive notice open');
    const notices = await page.evaluate(`({ summary: document.querySelector('.archive-notices-trigger')?.getAttribute('aria-label'), titles: Array.from(document.querySelectorAll('.archive-notice-title')).map((el) => el.textContent), bodies: Array.from(document.querySelectorAll('.archive-notice-body')).map((el) => el.textContent) })`);
    t.eq('archive notice bubble opens with the skip title and exact body, without the trust link notice', [notices.summary, notices.titles, notices.bodies], ['查看压缩包提示（1 项）', ['已跳过部分条目'], ['已跳过 4 个无法处理的文件（链接文件 1、特殊文件 3）；其余内容可正常预览。']]);

    // Nested archive depth notice is also expandable in the real browser.
    await page.goto(`${server.url}/nested.zip/inner.zip/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('islandhead')`, 3000);
    await page.mustWaitFor(`document.querySelector('.archive-notices-trigger') !== null`, 2000, 'nested archive notice trigger');
    await click(page, '.archive-notices-trigger');
    await page.mustWaitFor(`document.querySelector('.archive-notices')?.open === true`, 1500, 'nested archive notice open');
    const nestedNotices = await page.evaluate(`({ open: document.querySelector('.archive-notices')?.open === true, visible: document.querySelector('.archive-notices')?.getBoundingClientRect().height > 0, titles: Array.from(document.querySelectorAll('.archive-notice-title')).map((el) => el.textContent), bodies: Array.from(document.querySelectorAll('.archive-notice-body')).map((el) => el.textContent) })`);
    t.eq('nested archive depth notice opens with the configured maximum and download fallback copy',
      [nestedNotices.open, nestedNotices.visible, nestedNotices.titles, nestedNotices.bodies.some((body) => body.includes('已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。'))],
      [true, true, ['已达到最深嵌套层'], true], JSON.stringify(nestedNotices));

    // Wrong archive password keeps the dialog open with an inline alert and
    // exposes no entries.
    await page.goto(`${server.url}/encrypted.zip/`);
    await page.mustWaitFor(`window.__miradorIslands?.mounted.includes('archive') && document.getElementById('archive-unlock-dialog')?.open === true`, 4000, 'archive unlock dialog');
    await page.evaluate(`(() => { const input = document.getElementById('archive-unlock-password'); input.value = 'wrong-password'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await click(page, '#archive-unlock-submit');
    await page.mustWaitFor(`document.getElementById('archive-unlock-error')?.hidden === false && document.getElementById('archive-unlock-error')?.textContent.includes('密码不正确，或加密数据已损坏。')`, 4000, 'wrong password error shown');
    const wrongPassword = await page.evaluate(`({
      dialogOpen: document.getElementById('archive-unlock-dialog')?.open === true,
      role: document.getElementById('archive-unlock-error')?.getAttribute('role'),
      text: document.getElementById('archive-unlock-error')?.textContent || '',
      dirRows: document.querySelectorAll('.dir-row').length,
      leaksEntry: document.body.innerText.includes('secret'),
    })`);
    t.eq('wrong archive password stays in the dialog with role=alert copy and exposes no entries',
      [wrongPassword.dialogOpen, wrongPassword.role, wrongPassword.text.includes('密码不正确，或加密数据已损坏。'), wrongPassword.text.includes('请重新输入密码；如果仍然失败，压缩包可能已经损坏。'), wrongPassword.dirRows, wrongPassword.leaksEntry],
      [true, 'alert', true, true, 0, false], JSON.stringify(wrongPassword));

    // Toast copy and live region on a failed copy.
    await page.goto(`${server.url}/doc.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('filetools')`, 3000);
    t.eq('document topbar exposes no search entry, popover or form', await page.evaluate(`!document.getElementById('search-open') && !document.getElementById('search-pop') && !document.getElementById('search-form')`), true);
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); document.execCommand = () => false;`);
    await click(page, '#copy-file');
    const toast = await page.waitFor(`document.getElementById('mirador-toast') !== null`, 2500);
    const toastState = await page.evaluate(`({ text: document.getElementById('mirador-toast')?.textContent, role: document.getElementById('mirador-toast')?.getAttribute('role'), live: document.getElementById('mirador-toast')?.getAttribute('aria-live') })`);
    t.eq('copy failure toast announces the fixed recovery copy in a polite status region', [toast, toastState.text, toastState.role, toastState.live], [true, '复制失败：请允许剪贴板权限，或使用下载', 'status', 'polite']);
    t.eq('document visible copy has no old encoding wording or command-line leakage',
      await page.evaluate(`!document.body.innerText.includes('真实编码') && !document.body.innerText.includes('mirador settings-link') && !document.body.innerText.includes('mirador run')`), true);

    // Export menu copy.
    await page.evaluate(`HTMLAnchorElement.prototype.click = function () {};`);
    await click(page, '#export-html');
    await page.waitFor(`document.getElementById('export-menu')?.hidden === false`, 2000);
    const menu = await page.evaluate(`({ role: document.getElementById('export-menu')?.getAttribute('role'), label: document.getElementById('export-menu')?.getAttribute('aria-label'), items: Array.from(document.querySelectorAll('#export-menu .export-choice')).map((el) => ({ id: el.id, title: el.querySelector('.export-choice-title')?.textContent, desc: el.querySelector('.export-choice-desc')?.textContent })), focus: document.activeElement?.id })`);
    t.eq('export menu copy names both choices with descriptions and moves focus', [menu.role, menu.label, menu.focus, menu.items], ['menu', '导出 HTML', 'export-single', [{ id: 'export-single', title: '单文件 HTML', desc: '当前文档与图片，导出为单个 HTML 文件' }, { id: 'export-offline', title: '离线包', desc: '当前文档和可达资源，打包为 ZIP 文件' }]]);
    await press(page, 'Escape');
    t.eq('export menu closes on Escape and restores focus', await page.waitFor(`document.getElementById('export-menu')?.hidden === true && document.activeElement?.id === 'export-html'`, 1500), true);

    // Settings page: standalone copy, help triggers exist (no legacy count), confirm dialog copy.
    const link = newSettingsLink(server);
    await page.goto(link);
    await page.waitFor(`location.pathname === '/settings' && document.getElementById('settings-page') !== null`, 5000);
    const settings = await page.evaluate(`({ origin: location.origin, title: document.title, lang: document.documentElement.lang, h1: document.querySelector('.settings-standalone-head h1')?.textContent, islands: document.body.dataset.islands, buttons: Array.from(document.querySelectorAll('.settings-actions button')).map((b) => [b.value, b.textContent.trim()]), help: document.querySelectorAll('.field-help-trigger').length, helpPanels: document.querySelectorAll('.field-help').length, mediaHosts: document.querySelectorAll('.media-viewer-host').length, cmd: document.body.innerText.includes('mirador settings-link') || document.body.innerText.includes('mirador run'), oldEncoding: document.body.innerText.includes('真实编码'), topbar: !!document.querySelector('.topbar'), trustText: /Trust|trust|html_port|html-port|安全模式|安全级别|第二 origin/.test(document.body.innerText), removedCopyInMarkup: /Trust|trust|html_port|html-port|安全模式|安全级别|第二 origin/.test(document.body.textContent || ''), fields: Array.from(document.querySelectorAll('input[name], select[name], textarea[name]')).map((el) => el.name) })`);
    t.eq('settings page is a standalone zh-CN document with only the settings island', [settings.origin === server.settingsUrl, settings.title, settings.lang, settings.h1, settings.islands, settings.topbar], [true, '设置 · mirador', 'zh-CN', '设置', 'settings', false]);
    t.eq('settings page shows 保存 / 保存并重启 without command lines', [settings.buttons, settings.cmd], [[['save', '保存'], ['restart', '保存并重启']], false]);
    t.eq('settings page has no Trust/safe/html_port copy (visible or hidden help markup), old encoding wording or form fields', [settings.trustText, settings.removedCopyInMarkup, settings.oldEncoding, settings.fields.filter((name) => ['trust', 'trusted', 'safe', 'security_level', 'html_port', 'html-port'].includes(name))], [false, false, false, []]);
    t.eq('settings page exposes help triggers and panels without asserting a fixed count', [settings.help > 0, settings.helpPanels > 0], [true, true]);
    t.eq('standalone settings page never mounts the global media viewer host', settings.mediaHosts, 0);
    await page.evaluate(`(() => { const input = document.querySelector('input[name="archive_max_depth"]'); input.value = '3'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const settingsBefore = await readFile(server.settingsPath, 'utf8');
    await click(page, 'button[value="restart"]');
    const confirmOpen = await page.waitFor(`document.getElementById('settings-confirm-dialog')?.open === true`, 2500);
    const confirm = await page.evaluate(`({ title: document.getElementById('settings-confirm-title')?.textContent, desc: document.getElementById('settings-confirm-desc')?.textContent, items: Array.from(document.querySelectorAll('#settings-confirm-changes-list .settings-confirm-item')).map((el) => el.textContent.trim()), cancel: document.getElementById('settings-confirm-cancel')?.textContent, confirm: document.getElementById('settings-confirm-confirm')?.textContent, focus: document.activeElement?.id })`);
    t.eq('settings save confirmation lists the edited field and uses the fixed confirmation copy', [confirmOpen, confirm.title, confirm.desc, confirm.items, confirm.cancel, confirm.confirm, confirm.focus], [true, '确认保存设置', '共 1 项配置将写入运行单元配置，确认后立即保存。', ['压缩包最大嵌套深度（1–5）3'], '取消', '确认保存并重启', 'settings-confirm-cancel']);
    await click(page, '#settings-confirm-cancel');
    await page.mustWaitFor(`document.getElementById('settings-confirm-dialog')?.open === false`, 2000, 'settings confirm closed');
    const settingsAfter = await readFile(server.settingsPath, 'utf8');
    t.eq('cancelling the settings confirmation leaves the dialog closed, keeps the edit in the form and writes no config',
      [await page.evaluate(`document.querySelector('input[name="archive_max_depth"]')?.value === '3' && location.origin === ${JSON.stringify(server.settingsUrl)}`), settingsAfter === settingsBefore],
      [true, true], JSON.stringify({ settingsChanged: settingsAfter !== settingsBefore }));
  });
}

async function rootEmptyCopy(t, ctx) {
  const emptyRoot = join(ctx.fixtureTempDir, 'empty-root');
  await mkdir(emptyRoot, { recursive: true });
  await withServer({ root: emptyRoot, noSettings: true }, async (server) => {
    const { text } = await fetchText(`${server.url}/`);
    t.eq('root empty state copy has no parent action', [/data-empty-state="root"/.test(text), text.includes('<h1 id="empty-title">根目录为空</h1>'), text.includes('暂无文件或子目录。添加后刷新页面即可查看。'), text.includes('data-empty-action=')], [true, true, true, false]);
  });
}

export async function run(t, ctx) {
  const filteredDir = await prepare(ctx);
  try {
    await chmod(filteredDir, 0o444);
    const metadataRestricted = await stat(join(filteredDir, 'keep.md')).then(() => false, () => true);
    await withServer({ root: ctx.fixtureRoot }, async (server) => {
      await pageCopy(t, server, metadataRestricted);
      await browserCopy(t, ctx, server, metadataRestricted);
    });
  } finally {
    await chmod(filteredDir, 0o755).catch(() => {});
  }
  await rootEmptyCopy(t, ctx);
}
