// UI-11: copy and information architecture across pages, overlays and settings.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer, withPage, fetchText, newSettingsLink, sleep } from '../../support/harness.mjs';
import { click, press } from './_interaction-common.mjs';

const NAV_HEADERS = { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const textOf = (html, selector) => {
  const match = new RegExp(`<${selector}[^>]*>([\\s\\S]*?)</${selector}>`).exec(html);
  return match ? match[1].replace(/<[^>]+>/g, '').trim() : '';
};
const titleOf = (html) => /<title>([^<]*)<\/title>/.exec(html)?.[1] || '';

async function prepare(ctx) {
  await mkdir(join(ctx.fixtureRoot, 'empty', 'deep'), { recursive: true });
  await mkdir(join(ctx.fixtureRoot, 'shallow-empty'), { recursive: true });
  await mkdir(join(ctx.fixtureRoot, 'filtered', '.hidden'), { recursive: true });
  await writeFile(join(ctx.fixtureRoot, 'filtered', '.hidden', 'keep.md'), '# hidden\n');
  for (let i = 0; i < 45; i += 1) {
    await writeFile(join(ctx.fixtureRoot, `needle-${String(i).padStart(2, '0')}.md`), `# needle ${i}\n\nneedle 内容 ${i}\n`);
  }
}

async function pageCopy(t, server) {
  const pages = [
    ['/doc.md', 'doc.md · mirador', '文案文档'],
    ['/src.rs', 'src.rs · 源码 · mirador', '文案源码页'],
    ['/', 'root · mirador', ''],
    ['/empty/deep/', 'deep · mirador', '此目录为空'],
    ['/filtered/', 'filtered · mirador', '目录内容未显示'],
    ['/search?__mirador=search&q=关键词', '搜索 关键词 · mirador', '关键词'],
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
  const doc = (await fetchText(`${server.url}/doc.md`)).text;
  const actionLabels = [...doc.matchAll(/class="action[^"]*"[^>]*>[\s\S]*?<span>([^<]*)<\/span>/g)].map((match) => match[1]);
  t.eq('document island actions keep the fixed order and labels', actionLabels.slice(0, 7), ['搜索', '复制', '下载', '源码', '导出图片', '导出 PDF', '导出 HTML']);
  t.includes('document metadata labels the encoding as 检测编码', doc, '检测编码：UTF-8');
  const metaChips = [...doc.matchAll(/class="island-meta-item[^"]*"[^>]*>([^<]*)</g)].map((match) => match[1].trim());
  t.eq('document metadata keeps the five chips', [metaChips.length, metaChips[0], metaChips.includes('UTF-8'), metaChips.some((chip) => /^\d+ 行$/.test(chip)), metaChips.some((chip) => /^\d{4}-\d{2}-\d{2} /.test(chip))], [5, 'Markdown', true, true, true]);
  const src = (await fetchText(`${server.url}/src.rs`)).text;
  t.eq('source page keeps its title suffix, actions and detection label', [titleOf(src), src.includes('aria-label="在文件中搜索"'), src.includes('aria-label="复制全文"'), src.includes('检测编码：UTF-8'), src.includes('无内置格式化器')], ['src.rs · 源码 · mirador', true, true, true, false]);
  const dir = (await fetchText(`${server.url}/`)).text;
  t.eq('directory page has no redundant 项目数/目录/文件 group copy', [dir.includes('项目数'), dir.includes('class="group-title"'), dir.includes('>目录<'), dir.includes('>文件<')], [false, false, false, false]);

  // Search copy: 结果 not 命中, exact vs shown counts, empty states, continue-search copy.
  const search = (await fetchText(`${server.url}/search?__mirador=search&q=关键词`)).text;
  t.eq('search result page uses 结果 counts and quoted query heading', [textOf(search, 'h1'), search.includes('1 个文件'), search.includes('1 条结果'), search.includes('命中'), textOf(search, 'title')], ['搜索 “关键词”', true, true, false, '搜索 关键词 · mirador']);
  t.eq('search result rows are links with short labels', [/aria-label="打开 /.test(search), (search.match(/class="hit"/g) || []).length >= 1], [true, true]);
  const emptySearch = (await fetchText(`${server.url}/search?__mirador=search`)).text;
  t.includes('empty search query explains the content scope', emptySearch, '搜索文件名和内容，支持 Markdown 与文本文件。');
  t.includes('empty search query prompts for a keyword', emptySearch, '在上方输入关键词开始搜索。');
  const noResult = (await fetchText(`${server.url}/search?__mirador=search&q=不存在词`)).text;
  t.includes('no-result search copy suggests a shorter keyword', noResult, '没有找到相关内容。请换一个更短的关键词。');
  const more = (await fetchText(`${server.url}/search?__mirador=search&q=needle`)).text;
  t.eq('partial search batch reports 已显示 counts and keeps the continue link', [/data-search-state="partial"/.test(more), more.includes('已显示 40 个文件'), more.includes('已显示 120 条结果'), /这一轮搜索了 \d+ 个文件，还有更多文件未搜索。/.test(more), more.includes('继续搜索'), more.includes('data-search-exact="0"')], [true, true, true, true, true, true]);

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

async function browserCopy(t, ctx, server) {
  await withPage(ctx.browser, async (page) => {
    await page.setViewport(1440, 900);
    // Directory listing has no redundant group copy or item count.
    await page.goto(`${server.url}/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('dirrows')`, 3000);
    const dirText = await page.evaluate(`document.body.innerText`);
    t.eq('directory visible text has no 项目数/目录/文件 grouping labels', [dirText.includes('项目数'), /\n目录\n/.test(dirText), /\n文件\n/.test(dirText)], [false, false, false]);

    // Empty states visible copy: deep, shallow, filtered.
    await page.goto(`${server.url}/empty/deep/`);
    await page.waitFor(`document.querySelector('.empty-state') !== null`, 2500);
    const deep = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, desc: document.querySelector('.empty-desc')?.textContent, actions: Array.from(document.querySelectorAll('[data-empty-action]')).map((a) => a.textContent.trim()) })`);
    t.eq('deep empty state copy', [deep.state, deep.title, deep.desc, deep.actions], ['deep', '此目录为空', '暂无文件或子目录。', ['返回上一级', '返回首页']]);
    await page.goto(`${server.url}/shallow-empty/`);
    await page.waitFor(`document.querySelector('.empty-state') !== null`, 2500);
    const shallow = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, desc: document.querySelector('.empty-desc')?.textContent, actions: Array.from(document.querySelectorAll('[data-empty-action]')).map((a) => a.textContent.trim()) })`);
    t.eq('shallow empty state copy offers only the parent action', [shallow.state, shallow.title, shallow.desc, shallow.actions], ['shallow', '此目录为空', '暂无文件或子目录。', ['返回上一级']]);
    await page.goto(`${server.url}/filtered/`);
    await page.waitFor(`document.querySelector('.empty-state') !== null`, 2500);
    const filtered = await page.evaluate(`({ state: document.querySelector('.empty-state')?.dataset.emptyState, title: document.querySelector('.empty-state h1')?.textContent, desc: document.querySelector('.empty-desc')?.textContent, chip: document.querySelector('.empty-chip')?.textContent.trim() })`);
    t.eq('filtered empty state copy reports the hidden count', [filtered.state, filtered.title, filtered.desc, filtered.chip], ['filtered', '目录内容未显示', '暂无可显示的内容。', '1 项未显示']);

    // Search page visible copy stays free of 命中 and shows 结果.
    await page.goto(`${server.url}/search?__mirador=search&q=关键词`);
    await page.waitFor(`document.querySelector('.search-head h1') !== null`, 2500);
    const search = await page.evaluate(`({ h1: document.querySelector('.search-head h1')?.textContent, meta: Array.from(document.querySelectorAll('.search-head .badge-label')).map((el) => el.textContent.trim()), body: document.body.innerText })`);
    t.eq('search page visible counts read 个文件 / 条结果 and never 命中', [search.h1, search.meta, search.body.includes('命中')], ['搜索 “关键词”', ['1 个文件', '1 条结果'], false]);

    // Archive notices are visible through the native details summary.
    await page.goto(`${server.url}/links.zip/`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('islandhead')`, 3000);
    await sleep(250);
    await click(page, '.archive-notices-trigger');
    await page.waitFor(`document.querySelector('.archive-notices')?.open === true`, 1500);
    const notices = await page.evaluate(`({ summary: document.querySelector('.archive-notices-trigger')?.getAttribute('aria-label'), titles: Array.from(document.querySelectorAll('.archive-notice-title')).map((el) => el.textContent), bodies: Array.from(document.querySelectorAll('.archive-notice-body')).map((el) => el.textContent) })`);
    t.eq('archive notice bubble opens with the skip title and exact body, without the trust link notice', [notices.summary, notices.titles, notices.bodies], ['查看压缩包提示（1 项）', ['已跳过部分条目'], ['已跳过 4 个无法处理的文件（链接文件 1、特殊文件 3）；其余内容可正常预览。']]);

    // Toast copy and live region on a failed copy.
    await page.goto(`${server.url}/doc.md`);
    await page.waitFor(`window.__miradorIslands?.mounted.includes('filetools')`, 3000);
    await page.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); document.execCommand = () => false;`);
    await click(page, '#copy-file');
    const toast = await page.waitFor(`document.getElementById('mirador-toast') !== null`, 2500);
    const toastState = await page.evaluate(`({ text: document.getElementById('mirador-toast')?.textContent, role: document.getElementById('mirador-toast')?.getAttribute('role'), live: document.getElementById('mirador-toast')?.getAttribute('aria-live') })`);
    t.eq('copy failure toast announces the fixed recovery copy in a polite status region', [toast, toastState.text, toastState.role, toastState.live], [true, '复制失败：请允许剪贴板权限，或使用下载', 'status', 'polite']);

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
    const settings = await page.evaluate(`({ origin: location.origin, title: document.title, lang: document.documentElement.lang, h1: document.querySelector('.settings-standalone-head h1')?.textContent, islands: document.body.dataset.islands, buttons: Array.from(document.querySelectorAll('.settings-actions button')).map((b) => [b.value, b.textContent.trim()]), help: document.querySelectorAll('[data-tip]').length, helpPanels: document.querySelectorAll('.field-help').length, cmd: document.body.innerText.includes('mirador settings-link') || document.body.innerText.includes('mirador run'), topbar: !!document.querySelector('.topbar'), trustText: /Trust|trust|html_port|html-port|安全模式|安全级别|第二 origin/.test(document.body.innerText), fields: Array.from(document.querySelectorAll('input[name], select[name], textarea[name]')).map((el) => el.name) })`);
    t.eq('settings page is a standalone zh-CN document with only the settings island', [settings.origin === server.settingsUrl, settings.title, settings.lang, settings.h1, settings.islands, settings.topbar], [true, '设置 · mirador', 'zh-CN', '设置', 'settings', false]);
    t.eq('settings page shows 保存 / 保存并重启 without command lines', [settings.buttons, settings.cmd], [[['save', '保存'], ['restart', '保存并重启']], false]);
    t.eq('settings page has no Trust/safe/html_port copy or form fields', [settings.trustText, settings.fields.filter((name) => ['trust', 'trusted', 'safe', 'security_level', 'html_port', 'html-port'].includes(name))], [false, []]);
    t.eq('settings page exposes help triggers and panels without asserting a fixed count', [settings.help > 0, settings.helpPanels > 0], [true, true]);
    await page.evaluate(`(() => { const input = document.querySelector('input[name="archive_max_depth"]'); input.value = '3'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await click(page, 'button[value="restart"]');
    const confirmOpen = await page.waitFor(`document.getElementById('settings-confirm-dialog')?.open === true`, 2500);
    const confirm = await page.evaluate(`({ title: document.getElementById('settings-confirm-title')?.textContent, desc: document.getElementById('settings-confirm-desc')?.textContent, items: Array.from(document.querySelectorAll('#settings-confirm-changes-list .settings-confirm-item')).map((el) => el.textContent.trim()), cancel: document.getElementById('settings-confirm-cancel')?.textContent, confirm: document.getElementById('settings-confirm-confirm')?.textContent, focus: document.activeElement?.id })`);
    t.eq('settings save confirmation lists the edited field and uses the fixed confirmation copy', [confirmOpen, confirm.title, confirm.desc, confirm.items, confirm.cancel, confirm.confirm, confirm.focus], [true, '确认保存设置', '共 1 项配置将写入运行单元配置，确认后立即保存。', ['压缩包最大嵌套深度（1–5）3'], '取消', '确认保存并重启', 'settings-confirm-cancel']);
    await click(page, '#settings-confirm-cancel');
    await sleep(150);
    t.eq('cancelling the settings confirmation leaves the dialog closed and the form unsaved', await page.evaluate(`document.getElementById('settings-confirm-dialog')?.open === false && document.querySelector('input[name="archive_max_depth"]')?.value === '3'`), true);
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
  await prepare(ctx);
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await pageCopy(t, server);
    await browserCopy(t, ctx, server);
  });
  await rootEmptyCopy(t, ctx);
}
