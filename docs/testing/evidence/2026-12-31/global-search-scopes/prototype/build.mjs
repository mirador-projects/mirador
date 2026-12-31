// JetBrains 式「名称 / 内容」双范围搜索 —— 原型截图（只读静态原型，不改生产代码）。
// 做法：启动真实二进制服务（仓库根）→ 打开真实搜索浮层 → 注入原型 DOM（标签、名称行、内容组、
// 复制/空态/无结果、移动端/深色）→ Chrome 截图。名称数据为真实仓库路径按设计排序；
// 内容数据取真实 /_search q=搜索范围 的 4 个文档文件，其余状态为原型示意。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
const OUT = here;
const { launchBrowser, startServer, withPage } = await import(pathToFileURL(join(repoRoot, 'tests/support/harness.mjs')).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
const mark = (text, q) => { const lower = text.toLowerCase(); const ql = q.toLowerCase(); let out = ''; let from = 0; while (true) { const at = lower.indexOf(ql, from); if (at < 0) break; out += esc(text.slice(from, at)) + '<mark>' + esc(text.slice(at, at + ql.length)) + '</mark>'; from = at + ql.length; } return out + esc(text.slice(from)); };
const icon = (name) => `<span class='icon material-symbols-rounded gs-file-icon' data-icon='${name}' aria-hidden='true'></span>`;
const parentHref = (rel) => { const segs = rel.split('/'); segs.pop(); return segs.length ? '/' + segs.map(encodeURIComponent).join('/') + '/' : '/'; };
const TABS_CSS = ['.gs-tabs{display:flex;align-items:center;gap:4px;flex:0 0 auto;margin:8px 20px 0;}', '.gs-tab{appearance:none;border:0;background:transparent;color:var(--md-sys-color-on-surface-variant);font:var(--md-sys-typescale-label-medium);font-weight:500;padding:8px 12px 9px;min-height:36px;border-bottom:2px solid transparent;margin-bottom:-1px;border-radius:8px 8px 0 0;cursor:pointer;}', '.gs-tab.is-active{color:var(--md-sys-color-primary);border-bottom-color:var(--md-sys-color-primary);font-weight:600;}', '.gs-tab:focus-visible{outline:2px solid var(--md-sys-color-focus-ring);outline-offset:-2px;}', '@media (max-width:900px){.gs-tabs{margin:8px 12px 0;}.gs-tab{min-height:44px;padding:10px 12px;}}'].join('');
const COPY = {
  name: { tab: '名称', placeholder: '搜索文件名或目录名', label: '搜索文件名或目录名', hint: '当前目录 · 按文件名/目录名匹配 · 含隐藏/生成目录与空目录', empty: '输入关键词，搜索文件名或目录名。', noResults: '没有找到匹配的文件或目录。', foot: '↑↓ 选择 · Enter 定位 · Esc 关闭' },
  content: { tab: '内容', placeholder: '搜索文件内容', label: '搜索文件内容', hint: '当前目录 · 按文件内容匹配 · 文本文件 ≤ 2 MiB', empty: '输入关键词，搜索文件内容。', noResults: '没有找到匹配的内容。', foot: '↑↓ 选择 · Enter 打开 · Esc 关闭' },
  tabs: ['名称', '内容'],
};
// ---- 名称数据：真实仓库路径 + 设计排序（名称层级 -> 深度 -> 小写路径）----
async function walk(dir, out) { let entries; try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; } for (const e of entries) { const full = join(dir, e.name); const rel = full.slice(repoRoot.length + 1).split(path.sep).join('/'); const isDir = !e.isSymbolicLink() && e.isDirectory(); out.push({ path: rel, kind: isDir ? 'dir' : 'file' }); if (isDir) await walk(full, out); } }
import fs from 'node:fs/promises';
import path from 'node:path';
const all = [];
await walk(repoRoot, all);
function rankName(q) { const ql = q.toLowerCase(); const hits = []; for (const e of all) { const display = e.kind === 'dir' ? e.path + '/' : e.path; const lower = display.toLowerCase(); if (!lower.includes(ql)) continue; const base = e.kind === 'dir' ? e.path.split('/').pop().toLowerCase() : e.path.split('/').pop().toLowerCase(); let tier = 3; if (base === ql) tier = 0; else if (base.startsWith(ql)) tier = 1; else if (base.includes(ql)) tier = 2; hits.push({ ...e, tier, depth: e.path.split('/').length, lower, display }); } hits.sort((a, b) => a.tier - b.tier || a.depth - b.depth || (a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : a.path < b.path ? -1 : 1)); return hits; }
const nameHits = rankName('fixture');
const NAME_QUERY = 'fixture';
const nameRows = nameHits.slice(0, 50).map((h, idx) => { const label = h.kind === 'dir' ? `打开 ${h.path} 的上级目录` : `打开 ${h.path} 所在目录`; return `<a class='gs-item ${h.kind === 'dir' ? 'gs-dir' : 'gs-file'}' id='gs-opt-${idx + 1}' role='option' href='${esc(parentHref(h.path))}' aria-label='${esc(label)}' aria-selected='${idx === 0 ? 'true' : 'false'}' data-loading-scene='generic' data-gs-path='${esc(h.path)}'>${icon(h.kind === 'dir' ? 'folder' : 'draft')}<span class='gs-file-path'>${mark(h.display, NAME_QUERY)}</span></a>`; }).join('');
// ---- 内容数据：真实 /_search q=搜索范围，取 4 个文档文件 ----
const tmp = await mkdtemp(join(tmpdir(), 'mirador-proto-jetbrains-'));
const server = await startServer({ root: repoRoot, unitName: 'proto-jetbrains', configDir: join(tmp, 'config'), noSettings: true });
const CONTENT_QUERY = '搜索范围';
const api = await (await fetch(`${server.url}/_search?__mirador=search&q=${encodeURIComponent(CONTENT_QUERY)}`)).json();
const wanted = ['CHANGELOG.md'];
const contentItems = wanted.map((p) => api.items.find((i) => i.path === p)).filter(Boolean).sort((a, b) => (a.path.toLowerCase() < b.path.toLowerCase() ? -1 : 1));
let option = 0;
function lineHtml(item, line, hidden) { const n = ++option; return `<a class='gs-item gs-line' id='gs-opt-${n}' role='option' href='${esc(line.href)}' aria-label='${esc(`打开 ${item.path} 第 ${line.line} 行`)}' aria-selected='false' data-loading-scene='generic'${hidden ? ' hidden data-gs-extra' : ''}><span class='gs-line-no' aria-hidden='true'>${line.line}</span><span class='gs-line-text'>${mark(line.text, CONTENT_QUERY)}</span></a>`; }
function contentHtml(expandIndex) { option = 0; return contentItems.map((item, gi) => { let h = `<div class='gs-group' role='group' aria-label='${esc(item.path)}'>`; const head = ++option; h += `<a class='gs-item gs-file' id='gs-opt-${head}' role='option' href='${esc(parentHref(item.path))}' aria-label='${esc(`打开 ${item.path} 所在目录`)}' aria-selected='${head === 1 ? 'true' : 'false'}' data-loading-scene='generic' data-gs-path='${esc(item.path)}'>${icon('draft')}<span class='gs-file-path'>${mark(item.path, CONTENT_QUERY)}</span></a>`; const visible = item.lines.slice(0, 3); const rest = item.lines.slice(3); const expanded = gi === expandIndex; for (const l of visible) h += lineHtml(item, l, false); if (rest.length > 0) { if (expanded) { for (const l of rest) h += lineHtml(item, l, false); } else { for (const l of rest) h += lineHtml(item, l, true); } h += `<button class='gs-expand' type='button' data-gs-expand aria-expanded='${expanded ? 'true' : 'false'}'>${expanded ? '收起' : '展开全部'}</button>`; } h += '</div>'; return h; }).join(''); }
const resultsWrap = (summary, rows) => `<div class='gs-status'><p class='gs-summary' role='status' aria-live='polite'>${esc(summary)}</p></div><div class='gs-body' id='gs-results' role='listbox' aria-labelledby='gs-title'><div class='gs-list'>${rows}</div></div><div class='gs-more-wrap' hidden><span class='gs-more-status' data-gs-more-status role='status' aria-live='polite' hidden></span><button class='action gs-more-retry' type='button' data-gs-more-retry hidden>重试</button></div>`;
const stateWrap = (kind, text) => `<div class='gs-body' id='gs-results'><div class='gs-state gs-state-${kind}' role='status' aria-live='polite'><span class='gs-state-icon' aria-hidden='true'><span class='icon material-symbols-rounded' data-icon='search' aria-hidden='true'></span></span><p class='gs-state-text'>${esc(text)}</p></div></div>`;
async function openModal(page, server) { await page.goto(`${server.url}/AGENTS.md`); await page.waitFor(`document.documentElement.dataset.appReady === '1' && ['nav','appearance'].every((n) => window.__miradorIslands?.mounted.includes(n)) && Boolean(document.getElementById('gs-trigger'))`, 10000); await page.evaluate(`document.getElementById('gs-trigger').click()`); await page.waitFor(`Boolean(document.querySelector('[data-gs-overlay]')) && document.activeElement?.id === 'gs-input'`, 4000); }
async function inject(page, p) { await page.evaluate(`(() => { const p = ${JSON.stringify(p)}; let style = document.getElementById('proto-tabs-style'); if (!style) { style = document.createElement('style'); style.id = 'proto-tabs-style'; (document.head || document.documentElement).appendChild(style); } style.textContent = p.tabsCss; const dialog = document.querySelector('.gs-dialog'); if (!dialog) return; const oldTabs = dialog.querySelector('.gs-tabs'); if (oldTabs) oldTabs.remove(); const field = dialog.querySelector('.gs-field'); const tabs = document.createElement('div'); tabs.className = 'gs-tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '搜索范围'); for (const [id, label] of [['name', '名称'], ['content', '内容']]) { const b = document.createElement('button'); b.type = 'button'; b.className = 'gs-tab' + (p.active === id ? ' is-active' : ''); b.id = 'gs-tab-' + id; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(p.active === id)); b.setAttribute('aria-controls', 'gs-results'); b.textContent = label; tabs.appendChild(b); } field.insertAdjacentElement('afterend', tabs); const input = document.getElementById('gs-input'); input.value = p.query; input.setAttribute('placeholder', p.placeholder); input.setAttribute('aria-label', p.label); input.setAttribute('aria-expanded', p.expanded ? 'true' : 'false'); if (p.activeDesc) input.setAttribute('aria-activedescendant', p.activeDesc); else input.removeAttribute('aria-activedescendant'); const scope = dialog.querySelector('.gs-scope'); if (scope) scope.remove(); const results = dialog.querySelector('.gs-results'); results.setAttribute('data-state', p.state); results.removeAttribute('aria-busy'); results.innerHTML = p.resultsHtml; const foot = dialog.querySelector('.gs-foot'); foot.hidden = p.footHidden; foot.textContent = p.footText; })()`); }
const facts = async (page) => page.evaluate(`(() => { const active = document.querySelector('.gs-tab.is-active'); const list = document.querySelector('.gs-list'); return { tabs: Array.from(document.querySelectorAll('.gs-tab')).map((b) => b.textContent), activeTab: active ? active.textContent : '', scope: document.querySelector('.gs-scope')?.textContent || '', placeholder: document.getElementById('gs-input')?.getAttribute('placeholder') || '', state: document.querySelector('.gs-results')?.dataset.state || '', summary: document.querySelector('.gs-summary')?.textContent || '', stateText: document.querySelector('.gs-state-text')?.textContent || '', dirs: document.querySelectorAll('.gs-dir').length, groups: document.querySelectorAll('.gs-group').length, fileRows: document.querySelectorAll('.gs-file:not(.gs-group .gs-file)').length, lines: document.querySelectorAll('.gs-line').length, expands: Array.from(document.querySelectorAll('[data-gs-expand]')).map((b) => b.textContent), firstLabel: document.querySelector('[role=option]')?.getAttribute('aria-label') || '', selected: document.querySelector('.gs-item[aria-selected="true"]')?.getAttribute('aria-label') || '', foot: document.querySelector('.gs-foot')?.hidden ? '' : (document.querySelector('.gs-foot')?.textContent || ''), scrollWidth: document.documentElement.scrollWidth, innerWidth, listOverflow: list ? list.scrollWidth > list.clientWidth + 1 : false }; })()`);
const checks = [];
const shot = async (page, name) => { await page.screenshot(join(OUT, name)); };
const rec = (name, fact, extra = {}) => checks.push({ name, ...fact, ...extra });
const browser = await launchBrowser();
try {
  await withPage(browser, async (page) => {
    await page.setViewport(1440, 900);
    // 1) 名称 · 空态
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'name', query: '', placeholder: COPY.name.placeholder, label: COPY.name.label, hint: COPY.name.hint, state: 'empty', expanded: false, resultsHtml: stateWrap('empty', COPY.name.empty), footHidden: true, footText: '' });
    await sleep(450); rec('desktop-01-name-empty', await facts(page)); await shot(page, 'desktop-01-name-empty.png');
    // 2) 名称 · 结果（fixture → tests/fixtures/ 第一条）
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'name', query: NAME_QUERY, placeholder: COPY.name.placeholder, label: COPY.name.label, hint: COPY.name.hint, state: 'results', expanded: true, activeDesc: 'gs-opt-1', resultsHtml: resultsWrap('已显示 50 个结果', nameRows), footHidden: false, footText: COPY.name.foot });
    await sleep(450); rec('desktop-02-name-results', await facts(page), { totalHits: nameHits.length, top: nameHits.slice(0, 5).map((h) => `${h.kind}:${h.display}`) }); await shot(page, 'desktop-02-name-results.png');
    // 3) 名称 · 定位到父目录（/tests/ 高亮 fixtures）
    await page.goto(`${server.url}/tests/`);
    await page.waitFor(`Boolean(document.querySelector('.dir-row[data-name="fixtures"]')) && document.documentElement.dataset.appReady === '1'`, 10000);
    const locateFacts = await page.evaluate(`(() => { const row = document.querySelector('.dir-row[data-name="fixtures"]'); if (!row) return null; row.classList.add('is-return'); row.scrollIntoView({ block: 'center' }); const rect = row.getBoundingClientRect(); return { path: location.pathname, label: row.textContent.trim().slice(0, 60), highlighted: row.classList.contains('is-return'), visible: rect.top >= 0 && rect.bottom <= innerHeight, scrollTop: Math.round(document.querySelector('.content-card')?.scrollTop || 0) }; })()`);
    await sleep(450); rec('desktop-03-name-locate', locateFacts); await shot(page, 'desktop-03-name-locate.png');
    // 4) 内容 · 结果（默认 3 行 + 展开全部）
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'content', query: CONTENT_QUERY, placeholder: COPY.content.placeholder, label: COPY.content.label, hint: COPY.content.hint, state: 'results', expanded: true, activeDesc: 'gs-opt-1', resultsHtml: resultsWrap('找到 1 个文件', contentHtml(-1)), footHidden: false, footText: COPY.content.foot });
    await sleep(450); rec('desktop-04-content-results', await facts(page), { contentFiles: contentItems.map((i) => [i.path, i.lines.length]) }); await shot(page, 'desktop-04-content-results.png');
    // 5) 内容 · 展开全部（CHANGELOG.md 4 行；收起在末尾）
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'content', query: CONTENT_QUERY, placeholder: COPY.content.placeholder, label: COPY.content.label, hint: COPY.content.hint, state: 'results', expanded: true, activeDesc: 'gs-opt-1', resultsHtml: resultsWrap('找到 1 个文件', contentHtml(0)), footHidden: false, footText: COPY.content.foot });
    await sleep(450); rec('desktop-05-content-expanded', await facts(page)); await shot(page, 'desktop-05-content-expanded.png');
    // 6) 内容 · 无结果
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'content', query: '不存在的内容zz', placeholder: COPY.content.placeholder, label: COPY.content.label, hint: COPY.content.hint, state: 'no-results', expanded: false, resultsHtml: stateWrap('no-results', COPY.content.noResults), footHidden: true, footText: '' });
    await sleep(450); rec('desktop-06-content-no-results', await facts(page)); await shot(page, 'desktop-06-content-no-results.png');
    // 7) 深色 · 名称结果
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'name', query: NAME_QUERY, placeholder: COPY.name.placeholder, label: COPY.name.label, hint: COPY.name.hint, state: 'results', expanded: true, activeDesc: 'gs-opt-1', resultsHtml: resultsWrap('已显示 50 个结果', nameRows), footHidden: false, footText: COPY.name.foot });
    await page.evaluate(`document.documentElement.dataset.theme = 'dark'`);
    await sleep(450); rec('desktop-07-dark-name', await facts(page)); await shot(page, 'desktop-07-dark-name.png');
  });
  // 8) 移动端 390 · 名称结果
  await withPage(browser, async (page) => {
    await page.setViewport(390, 844);
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'name', query: NAME_QUERY, placeholder: COPY.name.placeholder, label: COPY.name.label, hint: COPY.name.hint, state: 'results', expanded: true, activeDesc: 'gs-opt-1', resultsHtml: resultsWrap('已显示 50 个结果', nameRows), footHidden: false, footText: COPY.name.foot });
    await sleep(450); rec('mobile-390-name-results', await facts(page)); await shot(page, 'mobile-390-01-name-results.png');
  });
  // 9) 移动端 320 · 内容结果
  await withPage(browser, async (page) => {
    await page.setViewport(320, 720);
    await openModal(page, server);
    await inject(page, { tabsCss: TABS_CSS, active: 'content', query: CONTENT_QUERY, placeholder: COPY.content.placeholder, label: COPY.content.label, hint: COPY.content.hint, state: 'results', expanded: true, activeDesc: 'gs-opt-1', resultsHtml: resultsWrap('找到 1 个文件', contentHtml(-1)), footHidden: false, footText: COPY.content.foot });
    await sleep(450); rec('mobile-320-content-results', await facts(page)); await shot(page, 'mobile-320-01-content-results.png');
  });
  await writeFile(join(OUT, 'prototype-check.json'), JSON.stringify({ checks, copy: COPY, nameQuery: NAME_QUERY, nameTotal: nameHits.length, contentQuery: CONTENT_QUERY, contentFiles: contentItems.map((i) => [i.path, i.lines.length]), generatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  for (const c of checks) console.log(JSON.stringify({ name: c.name, activeTab: c.activeTab, state: c.state, summary: c.summary, dirs: c.dirs, groups: c.groups, lines: c.lines, expands: c.expands, firstLabel: c.firstLabel, scrollWidth: c.scrollWidth, innerWidth: c.innerWidth, listOverflow: c.listOverflow }));
} finally {
  await browser.close().catch(() => {});
  await server.stop().catch(() => {});
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
