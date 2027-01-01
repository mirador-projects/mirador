// EXP-03: single-file HTML resource embedding, theme/fonts and file:// runtime.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withServer } from '../../support/harness.mjs';
import { loadExportPure, assertExportEmbedPure } from './_web-pure.mjs';
import {
  click,
  installDownloadCapture,
  waitForDownload,
  downloadMeta,
  downloadText,
  writeExportFile,
  startSingleExport,
  waitForExportDialog,
  dialogSnapshot,
  parseRuntimePages,
  exportLinks,
  captureRequests,
  fixtureBytes,
  installClipboardMock,
} from './_web-helpers.mjs';

async function mountExport(page, url) {
  await page.goto(url);
  const mounted = await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 6000);
  if (!mounted) throw new Error(`export island did not mount on ${url}`);
}

function fontFaces(html) {
  return html.match(/@font-face\s*\{[^}]*\}/g) || [];
}

async function writeHugeCode(ctx) {
  await writeFile(join(ctx.fixtureRoot, 'huge-code.md'), `# Huge\n\n\`\`\`python\n${'x = 1\n'.repeat(50000)}\`\`\`\n`);
}

async function cleanLightExport(t, ctx, server) {
  return ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/doc.md`);
    await page.evaluate(`localStorage.setItem('mirador-theme', 'light'); localStorage.setItem('mirador-palette', 'tide')`);
    await page.reload();
    await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 5000);
    t.eq('clean export starts from light/tide', await page.evaluate(`({ theme: document.documentElement.dataset.theme, palette: document.documentElement.dataset.palette })`), { theme: 'light', palette: 'tide' });
    await installDownloadCapture(page);
    await startSingleExport(page);
    await waitForDownload(page, 1, 15000);
    const meta = await downloadMeta(page, 0);
    const html = await downloadText(page, 0);
    t.eq('single-file export downloads doc.html', [meta.name, meta.type.includes('text/html'), html.startsWith('<!doctype html>')], ['doc.html', true, true]);
    t.eq('clean export shows no confirmation dialog and removes the export overlay', [await page.evaluate(`document.querySelector('.export-confirm') === null`), await page.waitFor(`document.querySelector('.loading-overlay') === null`, 2500)], [true, true]);

    t.eq('standalone root carries zh-CN, no-export-js, current theme/palette and only the title', [
      html.includes('<html lang="zh-CN" class="no-export-js" data-theme="light" data-palette="tide">'),
      html.includes('<title>doc</title>'),
      html.includes('<meta charset="utf-8">'),
    ], [true, true, true]);
    t.eq('standalone keeps the article body without app chrome', [
      html.includes('<div class="doc-prose" data-mirador-markdown="1"><article class="markdown-body">'),
      !html.includes('class="topbar"'),
      !html.includes('class="crumbs"'),
      !html.includes('class="toc-rail"') && !html.includes('class="toc-island"'),
      !html.includes('class="island-head') && !html.includes('class="page-head'),
      !html.includes('id="export-png"') && !html.includes('id="export-html"'),
    ], [true, true, true, true, true, true]);

    const pic = (await fixtureBytes(ctx, 'pic.png')).toString('base64');
    const photo = (await fixtureBytes(ctx, 'photo.jpg')).toString('base64');
    const gif = (await fixtureBytes(ctx, 'anim.gif')).toString('base64');
    const svg = (await fixtureBytes(ctx, 'vector.svg')).toString('base64');
    const webp = (await fixtureBytes(ctx, 'pixel.webp')).toString('base64');
    const dataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    t.eq('same-origin PNG/JPEG/GIF/SVG/WebP bytes become exact data URIs', [
      html.includes(`data:image/png;base64,${pic}`),
      html.includes(`data:image/jpeg;base64,${photo}`),
      html.includes(`data:image/gif;base64,${gif}`),
      html.includes(`data:image/svg+xml;base64,${svg}`),
      html.includes(`data:image/webp;base64,${webp}`),
    ], [true, true, true, true, true]);
    t.eq('existing data URIs are preserved unchanged', html.includes(dataUri), true);
    t.eq('picture/source/srcset are rewritten to data URIs', [
      html.includes(`<source srcset="data:image/png;base64,${pic} 1x, data:image/jpeg;base64,${photo} 2x"`),
      html.includes(`srcset="data:image/png;base64,${pic} 1x, data:image/jpeg;base64,${photo} 2x"`),
      !html.includes('srcset="pic.png'),
      !html.includes('src="/pic.png"'),
    ], [true, true, true, true]);
    t.eq('raw s, tables and blockquotes survive in the article', [
      html.includes('<s>删除线语义</s>'),
      html.includes('data-table-layout="1"'),
      html.includes('jdbc:postgresql://db-prod-01.internal.example.com:5432/orders_prod'),
      html.includes('<blockquote'),
      html.includes('id="root-section"'),
    ], [true, true, true, true, true]);
    t.eq('no Material Symbols font or server asset URL is embedded', [
      !html.includes('Material Symbols'),
      !html.includes('material-symbols-rounded.woff2'),
      !html.includes('/_assets/'),
      !html.includes('mirador.invalid'),
    ], [true, true, true, true]);

    const faces = fontFaces(html);
    t.eq('the doc embeds Roboto normal/italic/mono only', [
      faces.length,
      faces.filter((face) => face.includes('font-family: "Roboto"') || face.includes('font-family:"Roboto"')).length,
      faces.some((face) => face.includes('font-style: italic')),
      faces.some((face) => face.includes('Roboto Mono')),
      faces.every((face) => face.includes('data:font/woff2;base64,')),
    ], [3, 2, true, true, true]);
    t.eq('light export prunes other palettes and dark selectors', [
      !html.includes('[data-palette="moss"]'),
      !html.includes('[data-palette="rose"]'),
      !html.includes('[data-theme="dark"]'),
      !html.includes('prefers-color-scheme: dark'),
    ], [true, true, true, true]);
    t.eq('export CSS reuses the shared print rules for tables', [
      html.includes('@page { margin: 16mm 14mm; }'),
      html.includes('.markdown-body .table-scroll { overflow: visible !important;'),
      html.includes('.markdown-body col { width: auto !important; }'),
      html.includes('.markdown-body th, .markdown-body td { width: auto !important;'),
      html.includes('table-layout: fixed !important'),
      html.includes('html.no-export-js .copy-btn { display: none; }'),
      html.includes('@media print'),
    ], [true, true, true, true, true, true, true]);
    t.eq('code blocks are rebuilt with language bar, highlighting and copy button', [
      html.includes('class="code-bar"'),
      html.includes('class="copy-btn"'),
      html.includes('class="language-python hljs"'),
      html.includes('var __MIRADOR_PAGES_LIST'),
      html.includes('hashchange'),
    ], [true, true, true, true, true]);

    const pages = parseRuntimePages(html);
    t.eq('recursive clean export embeds five Markdown pages (dedupe + directory listing)', [
      pages?.length,
      pages?.every((page) => page.kind === 'markdown'),
      pages?.map((page) => page.id),
      pages?.[0]?.html,
    ], [5, true, [1, 2, 3, 4, 5], '']);

    const fileUrl = await writeExportFile(ctx, 'doc.html', html);
    const requests = await captureRequests(page);
    await page.goto(fileUrl);
    const booted = await page.waitFor(`document.documentElement.classList.contains('no-export-js') === false && document.body.textContent.includes('单文件导出')`, 5000);
    t.eq('exported file opens offline, runs its runtime and drops no-export-js', booted, true);
    // The exported document is a normal scrolling page at every width: the
    // fixed-shell root lock belongs to app pages only.
    await page.setViewport(390, 420);
    const narrowScroll = await page.evaluate(`(() => { const se = document.scrollingElement; const overflowY = getComputedStyle(document.documentElement).overflowY; se.scrollTop = se.scrollHeight; return { overflowY, canScroll: se.scrollHeight > se.clientHeight + 1, scrolledTo: se.scrollTop }; })()`);
    t.eq('single-file export keeps native page scrolling at 390px', [narrowScroll.overflowY !== 'hidden', narrowScroll.canScroll, narrowScroll.scrolledTo > 0], [true, true, true]);
    await page.evaluate(`document.scrollingElement.scrollTop = 0`);
    await page.setViewport(1440, 900);
    const links = await exportLinks(page);
    t.eq('internal docs become in-file hash routes; anchors keep #p1-; raw/download/view/root/text/external stay absolute', [
      links['Guide']?.startsWith('#p'),
      links['Child']?.startsWith('#p'),
      links['Dir']?.startsWith('#p'),
      links['Anchor'],
      links['External'],
      links['Home'],
      links['Raw'],
      links['Download'],
      links['View'],
      links['Marker'],
      links['Text'],
    ], [
      true,
      true,
      true,
      '#p1-root-section',
      'https://example.com/docs',
      `${server.url}/`,
      `${server.url}/guide.md?raw=1`,
      `${server.url}/guide.md?download=1`,
      `${server.url}/guide.md?view=1`,
      `${server.url}/guide.md?__mirador=export`,
      `${server.url}/note.txt`,
    ]);
    const mediaState = await page.evaluate(`(() => ({
      chrome: ['.topbar', '.crumbs', '.toc', '.island-head', '.page-head', '#export-png'].filter((sel) => document.querySelector(sel)).length,
      images: Array.from(document.querySelectorAll('img[src]')).every((img) => img.src.startsWith('data:')),
      sources: Array.from(document.querySelectorAll('source')).every((source) => (source.getAttribute('srcset') || '').trim().startsWith('data:')),
      stylesheets: document.querySelectorAll('link[rel="stylesheet"]').length,
      fontFamilies: Array.from(document.fonts).map((face) => face.family),
      fontsReady: document.fonts.status,
      zoomHref: document.querySelector('a.zoom')?.getAttribute('href') || '',
    }))()`);
    t.eq('offline document has no app chrome, only data images and embedded fonts', [
      mediaState.chrome,
      mediaState.images,
      mediaState.sources,
      mediaState.stylesheets,
      mediaState.fontFamilies.includes('Roboto') && mediaState.fontFamilies.includes('Roboto Mono'),
      mediaState.zoomHref,
    ], [0, true, true, 0, true, `${server.url}/pic.png`]);

    const tableMeasure = () => page.evaluate(`(() => {
      const table = Array.from(document.querySelectorAll('.markdown-body table')).find((node) => node.textContent.includes('jdbc:postgresql'));
      const wrap = table?.closest('.table-scroll');
      const cols = table ? Array.from(table.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width))) : [];
      const longCell = table?.querySelector('tbody tr td:nth-child(2)');
      const longHeader = table?.querySelectorAll('thead th')[1];
      return {
        layouts: document.querySelectorAll('.markdown-body table[data-table-layout]').length,
        cols,
        fills: Boolean(table && wrap && Math.abs(table.getBoundingClientRect().width - wrap.getBoundingClientRect().width) <= 2),
        scrollable: Boolean(wrap && wrap.scrollWidth > wrap.clientWidth + 1),
        longWrapped: Boolean(longCell && longCell.getBoundingClientRect().height > 40),
        longNowrap: Boolean(longHeader && longHeader.hasAttribute('data-table-nowrap')),
        pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      };
    })()`);
    // The runtime lays out once on DOM ready and again after the embedded fonts
    // finish loading; wait for the settled layout (filled width + wrapped long
    // column) instead of just the first `data-table-layout` marker.
    await page.waitFor(`(() => {
      const table = Array.from(document.querySelectorAll('.markdown-body table')).find((node) => node.textContent.includes('jdbc:postgresql'));
      const wrap = table?.closest('.table-scroll');
      const cell = table?.querySelector('tbody tr td:nth-child(2)');
      const cols = table ? Array.from(table.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width))) : [];
      return document.querySelectorAll('.markdown-body table[data-table-layout]').length >= 2
        && Boolean(table && wrap && cols.length >= 2)
        && Math.abs(table.getBoundingClientRect().width - wrap.getBoundingClientRect().width) <= 2
        && Boolean(cell && cell.getBoundingClientRect().height > 40);
    })()`, 5000);
    const initialTables = await tableMeasure();
    t.eq('offline export applies the shared table layout to raw and Markdown tables', [
      initialTables.layouts,
      initialTables.fills,
      initialTables.scrollable,
      initialTables.cols[0] === 96,
      initialTables.cols[1] >= 1000,
      initialTables.longWrapped,
      initialTables.longNowrap,
      initialTables.pageOverflow,
    ], [2, true, false, true, true, true, false, false]);

    await page.evaluate(`document.execCommand = () => true;`);
    await click(page, '.copy-btn');
    const copied = await page.waitFor(`document.querySelector('.copy-label')?.textContent === '已复制' && document.querySelector('.copy-btn')?.dataset.copyState === 'copied'`, 2000);
    const copyState = await page.evaluate(`(() => { const button = document.querySelector('.copy-btn'); return { aria: button?.getAttribute('aria-label'), path: button?.querySelector('svg path')?.getAttribute('d'), animation: getComputedStyle(button.querySelector('svg')).animationName }; })()`);
    t.eq('offline copy button shows copied state, check glyph and pop animation', [copied, copyState.aria, copyState.path, copyState.animation], [true, '已复制', 'M20 6 9 17l-5-5', 'copy-feedback-pop']);
    t.eq('offline copy button returns to idle after its feedback timer', await page.waitFor(`document.querySelector('.copy-btn')?.dataset.copyState === 'idle' && document.querySelector('.copy-label')?.textContent === '复制' && document.querySelector('.copy-btn')?.getAttribute('aria-label') === '复制代码' && document.querySelector('.copy-btn svg rect') !== null`, 5000), true);

    await page.setViewport(1000, 900);
    await page.waitFor(`(() => {
      const node = Array.from(document.querySelectorAll('.markdown-body table')).find((table) => table.textContent.includes('jdbc:postgresql'));
      const wrap = node?.closest('.table-scroll');
      const cell = node?.querySelector('tbody tr td:nth-child(2)');
      const cols = node ? Array.from(node.querySelectorAll(':scope > colgroup[data-table-cols] > col')).map((col) => Math.round(parseFloat(col.style.width))) : [];
      return Boolean(node && wrap && node.getBoundingClientRect().width <= 910)
        && cols.length >= 2 && cols[0] === 96 && cols[1] < ${initialTables.cols[1]}
        && Math.abs(node.getBoundingClientRect().width - wrap.getBoundingClientRect().width) <= 2
        && Boolean(cell && cell.getBoundingClientRect().height > 40);
    })()`, 4000);
    const resizedTables = await tableMeasure();
    t.eq('offline export reflows tables on resize with the embedded shared runtime', [
      resizedTables.cols[0] === 96,
      resizedTables.cols[1] < initialTables.cols[1],
      resizedTables.fills,
      resizedTables.scrollable,
      resizedTables.longWrapped,
    ], [true, true, true, false, true]);
    await page.setViewport(1440, 900);
    await page.waitFor(`(() => { const node = Array.from(document.querySelectorAll('.markdown-body table')).find((table) => table.textContent.includes('jdbc:postgresql')); return Boolean(node && node.getBoundingClientRect().width >= 1000); })()`, 3000);

    await page.evaluate(`(() => { const link = Array.from(document.querySelectorAll('a[href^="#p"]')).find((a) => a.textContent.trim() === 'Guide'); link?.click(); })()`);
    t.eq('in-file navigation shows the linked Guide page', await page.waitFor(`location.hash.startsWith('#p') && document.body.textContent.includes('详情内容') && !document.body.textContent.includes('单文件导出')`, 3000), true);
    const external = requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:'));
    t.eq('offline document makes zero external requests', external, []);
    return { html, fileUrl };
  });
}

async function darkMossAndPlain(t, ctx, page, server) {
  await page.setViewport(1440, 900);
  await mountExport(page, `${server.url}/doc.md`);
  await page.evaluate(`localStorage.setItem('mirador-theme', 'dark'); localStorage.setItem('mirador-palette', 'moss')`);
  await page.reload();
  await page.waitFor(`window.__miradorIslands?.mounted.includes('export')`, 5000);
  await installDownloadCapture(page);
  await startSingleExport(page);
  await waitForDownload(page, 1, 15000);
  const html = await downloadText(page, 0);
  t.eq('dark/moss export writes the current theme and palette and prunes others', [
    html.includes('data-theme="dark"') && html.includes('data-palette="moss"'),
    html.includes('[data-palette="moss"]'),
    html.includes('[data-theme="dark"]'),
    !html.includes('[data-palette="rose"]'),
  ], [true, true, true, true]);
  const fileUrl = await writeExportFile(ctx, 'dark.html', html);
  await page.goto(fileUrl);
  await page.waitFor(`document.body.textContent.includes('单文件导出')`, 5000);
  const tokens = await page.evaluate(`(() => { const style = getComputedStyle(document.documentElement); return { primary: style.getPropertyValue('--md-sys-color-primary').trim(), surface: style.getPropertyValue('--md-sys-color-surface').trim(), bodyBg: getComputedStyle(document.body).backgroundColor }; })()`);
  t.eq('dark/moss CSS actually applies offline', [tokens.primary, tokens.surface, tokens.bodyBg], ['#96d5a6', '#101510', 'rgb(16, 21, 16)']);

  // No emphasis/code in plain.md: only the regular Roboto face is embedded.
  await mountExport(page, `${server.url}/plain.md`);
  await installDownloadCapture(page);
  await startSingleExport(page);
  await waitForDownload(page, 1, 12000);
  const plain = await downloadText(page, 0);
  const faces = fontFaces(plain);
  t.eq('plain document embeds only Roboto normal', [faces.length, faces[0]?.includes('Roboto'), faces.some((face) => face.includes('Roboto Mono') || face.includes('italic'))], [1, true, false]);
  t.eq('plain export keeps content and no dialog', [plain.includes('没有强调、没有代码'), plain.includes('class="doc-prose"')], [true, true]);
}

async function rawExport(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/raw.md`);
    await installDownloadCapture(page);
    await startSingleExport(page);
    await waitForDownload(page, 1, 12000);
    const html = await downloadText(page, 0);
    t.eq('raw HTML export keeps inline script, onclick handler and copy runtime', [
      html.includes('document.body.dataset.raw = "1"'),
      html.includes('onclick='),
      html.includes('copy-btn'),
    ], [true, true, true]);
    const fileUrl = await writeExportFile(ctx, 'raw.html', html);
    const requests = await captureRequests(page);
    await page.goto(fileUrl);
    t.eq('raw export script executes offline', await page.waitFor(`document.body.dataset.raw === '1'`, 3000), true);
    await page.evaluate(`document.querySelector('button[onclick]')?.click()`);
    t.eq('raw export inline handler still works offline', await page.waitFor(`document.querySelector('button[onclick]')?.dataset.clicked === '1'`, 2000), true);
    t.eq('raw offline file makes no external requests', requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:')), []);
  });
}

async function htmlPageExport(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/html-doc.md`);
    await installDownloadCapture(page);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    const dialog = await dialogSnapshot(page);
    t.eq('HTML page export warns about scripts and media/iframe before downloading', [
      dialog.subtitle.includes('2 个脚本'),
      dialog.subtitle.includes('3 个媒体或嵌入内容'),
      dialog.groups.map((group) => group.title),
      dialog.copy,
      dialog.buttons.find(([id]) => id === 'export-confirm-continue')?.[1],
      dialog.message,
      await page.evaluate(`window.__downloads.length`),
    ], [
      true,
      true,
      ['未能内嵌的脚本（2）', '无法离线内嵌的媒体或 iframe（3）'],
      true,
      '跳过并导出',
      '继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？',
      0,
    ]);
    t.eq('HTML page export groups list their paths and approved help copy', [
      dialog.groups[0].paths,
      dialog.groups[1].paths,
      dialog.groups[0].help.includes('这些脚本无法在单文件 HTML 中内嵌'),
      dialog.groups[0].help.includes('继续导出会跳过这些脚本并保留原地址。'),
      dialog.groups[1].help.includes('音视频、iframe、frame、object、embed 等外部内容无法在单文件 HTML 中离线内嵌。'),
      dialog.groups[1].help.includes('继续导出会保留原地址。'),
    ], [
      ['assets/module.js', 'assets/data.json'],
      ['anim.gif', 'anim.gif', 'sub/child.md'],
      true,
      true,
      true,
      true,
    ]);
    await click(page, '#export-confirm-continue');
    await waitForDownload(page, 1, 15000);
    const html = await downloadText(page, 0);
    t.eq('HTML page CSS is inlined; classic script is embedded; module/non-JS scripts stay absolute', [
      !html.includes('assets/style.css'),
      html.includes('.imported-probe'),
      html.includes('document.body.dataset.classic'),
      html.includes('assets/module.js') && html.includes(server.url),
      html.includes('assets/data.json'),
      html.includes('data:image/jpeg;base64,') && html.includes('data:image/png;base64,'),
    ], [true, true, true, true, true, true]);

    const fileUrl = await writeExportFile(ctx, 'html-page.html', html);
    await page.goto(fileUrl);
    await page.waitFor(`document.body.textContent.includes('HTML 资源')`, 5000);
    const htmlLink = await page.evaluate(`Array.from(document.querySelectorAll('a[href^="#p"]')).find((a) => a.textContent.trim() === 'Page')?.getAttribute('href') || ''`);
    await page.evaluate(`(() => { const link = Array.from(document.querySelectorAll('a[href^="#p"]')).find((a) => a.textContent.trim() === 'Page'); link?.click(); })()`);
    const switched = await page.waitFor(`document.body.classList.contains('embedded-html') && document.getElementById('page-marker') !== null`, 3000);
    const state = await page.evaluate(`(() => {
      const marker = document.getElementById('page-marker');
      const styleProbe = document.getElementById('style-probe');
      const imported = document.getElementById('imported-probe');
      const moduleScript = Array.from(document.scripts).find((script) => script.type === 'module');
      const dataScript = Array.from(document.scripts).find((script) => script.type === 'application/json');
      const classic = Array.from(document.scripts).find((script) => !script.src && script.textContent.includes('document.body.dataset.classic'));
      return {
        title: document.title,
        lang: document.documentElement.lang,
        ran: document.body.dataset.classic,
        classic: Boolean(classic),
        markerColor: getComputedStyle(marker).color,
        bodyBg: getComputedStyle(document.body).backgroundImage,
        importedBg: getComputedStyle(imported).backgroundImage,
        styleBg: styleProbe.style.backgroundImage,
        video: document.querySelector('video')?.getAttribute('src'),
        audio: document.querySelector('audio')?.getAttribute('src'),
        iframe: document.querySelector('iframe')?.getAttribute('src'),
        module: moduleScript?.getAttribute('src'),
        data: dataScript?.getAttribute('src'),
        links: document.querySelectorAll('link[rel="stylesheet"]').length,
        styles: document.querySelectorAll('style').length,
        guide: Array.from(document.querySelectorAll('a')).find((a) => a.textContent.trim() === 'Guide from HTML')?.getAttribute('href'),
      };
    })()`);
    t.eq('switching to the embedded HTML page restores head/body/scripts and inline CSS', [
      switched,
      htmlLink.startsWith('#p'),
      state.title,
      state.lang,
      state.ran,
      state.classic,
      state.markerColor,
    ], [true, true, '嵌入 HTML 页', 'zh-CN', '1', true, 'rgb(12, 34, 56)']);
    t.eq('embedded CSS, @import and style-attribute URLs all became data URIs', [
      state.bodyBg.includes('data:image/png;base64,'),
      state.importedBg.includes('data:image/jpeg;base64,'),
      state.styleBg.includes('data:image/png;base64,'),
      state.links,
      state.styles >= 2,
    ], [true, true, true, 0, true]);
    t.eq('media/iframe are absolutised while module and non-JS scripts stay external and typed', [
      state.video,
      state.audio,
      state.iframe,
      state.module,
      state.data,
      state.guide?.startsWith('#p'),
    ], [
      `${server.url}/anim.gif`,
      `${server.url}/anim.gif`,
      `${server.url}/sub/child.md`,
      `${server.url}/assets/module.js`,
      `${server.url}/assets/data.json`,
      true,
    ]);
  });
}

async function missingMediaExport(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/missing-media.md`);
    await installDownloadCapture(page);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    const dialog = await dialogSnapshot(page);
    t.eq('missing image and video trigger per-item partial-export groups', [dialog.subtitle.includes('1 张图片'), dialog.subtitle.includes('1 个音视频'), dialog.groups.map((group) => group.title), dialog.groups.map((group) => group.paths), await page.evaluate(`window.__downloads.length`)], [true, true, ['未能内嵌的图片（1）', '无法离线内嵌的媒体或 iframe（1）'], [['missing.png'], ['anim.gif']], 0]);
    await click(page, '#export-confirm-continue');
    await waitForDownload(page, 1, 15000);
    const html = await downloadText(page, 0);
    t.eq('failed image and raw Markdown media keep absolute URLs in the export', [
      html.includes(`src="${server.url}/missing.png"`),
      html.includes(`src="${server.url}/anim.gif"`) && !html.includes('src="anim.gif"'),
    ], [true, true]);
  });
}

async function externalImages(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/doc.md`);
    await installDownloadCapture(page);
    // Unreachable external URLs exercise the "best effort CORS/fetch fails"
    // branch portably. The reachable CORS-enabled cross-origin success branch
    // runs in `_web-pure.mjs`; EXP-03 documents why headless Chrome cannot
    // exercise it here.
    await page.evaluate(`(() => { const article = document.querySelector('.markdown-body'); article.insertAdjacentHTML('beforeend', '<img id="ext-ok" src="http://127.0.0.1:1/ok.png" alt="ok"><img id="ext-no" src="http://127.0.0.1:1/nocors.png" alt="no">'); })()`);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    const dialog = await dialogSnapshot(page);
    t.eq('unreachable external images stay outside the package and appear in the image group', [dialog.subtitle.includes('2 张图片'), dialog.groups.map((group) => group.title), dialog.groups[0]?.paths, await page.evaluate(`window.__downloads.length`)], [true, ['未能内嵌的图片（2）'], ['http://127.0.0.1:1/ok.png', 'http://127.0.0.1:1/nocors.png'], 0]);
    await click(page, '#export-confirm-continue');
    await waitForDownload(page, 1, 15000);
    const html = await downloadText(page, 0);
    t.eq('failed external images keep their absolute URLs', [
      html.includes('src="http://127.0.0.1:1/ok.png"'),
      html.includes('src="http://127.0.0.1:1/nocors.png"'),
    ], [true, true]);
  });
}

async function hugeCodeExport(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    await mountExport(page, `${server.url}/huge-code.md`);
    await installDownloadCapture(page);
    await startSingleExport(page);
    await waitForDownload(page, 1, 25000);
    const html = await downloadText(page, 0);
    t.eq('over-256K code block skips highlighting without blocking export', [
      html.includes('data-highlight-skipped="1"'),
      html.includes('高亮已关闭'),
      html.includes('class="code-bar"'),
      html.includes('class="copy-btn"'),
      !html.includes('class="hljs language-python"'),
    ], [true, true, true, true, true]);
  });
}

async function budgetExport(t, ctx) {
  await withServer({ root: ctx.fixtureRoot, extraArgs: ['--export-max-bytes', '1'] }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(1440, 900);
      await mountExport(page, `${server.url}/image-only.md`);
      await installDownloadCapture(page);
      await startSingleExport(page);
      await waitForExportDialog(page, 12000);
      const dialog = await dialogSnapshot(page);
      t.eq('--export-max-bytes 1 reports the budget group and B-unit setting', [
        dialog.subtitle.includes('1 张图片未内嵌'),
        dialog.subtitle.includes('超出导出大小上限'),
        dialog.groups.length,
        dialog.groups[0]?.title,
        dialog.groups[0]?.paths,
        dialog.groups[0]?.hint,
        dialog.copy,
      ], [
        true,
        true,
        1,
        '部分资源超出导出资源上限（1）',
        ['/pic.png'],
        '导出资源上限：当前 1 B（可在设置页「导出」分组调整）',
        true,
      ]);
      await installClipboardMock(page);
      await click(page, '#export-confirm-copy');
      await page.waitFor(`window.__copied.length > 0`, 3000);
      const feedback = await page.evaluate(`window.__copied`);
      t.eq('budget-caused image is attributed to the budget group only and uses the content path label', [
        feedback.includes('【部分资源超出导出资源上限】'),
        feedback.includes('未内嵌内容：\n- /pic.png'),
        feedback.includes('【未能内嵌的图片】'),
        feedback.includes('未内嵌汇总：1 张图片'),
      ], [true, true, false, true]);
      await click(page, '#export-confirm-continue');
      await waitForDownload(page, 1, 15000);
      const html = await downloadText(page, 0);
      const pic = (await fixtureBytes(ctx, 'pic.png')).toString('base64');
      t.eq('over-budget image falls back to its absolute URL', [
        html.includes(`src="${server.url}/pic.png"`),
        !html.includes(`data:image/png;base64,${pic}`),
      ], [true, true]);
    });
  });
}

async function fontFailureExport(t, ctx, server) {
  await ctx.withPage(async (page) => {
    await page.setViewport(1440, 900);
    // Intercept before page load so neither the page font cache nor a cached
    // same-origin response can satisfy the export's font fetch.
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*roboto-latin-wght-normal.woff2*', requestStage: 'Request' }] });
    page.cdp.on('Fetch.requestPaused', (params) => {
      page.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' }).catch(() => {});
    });
    await mountExport(page, `${server.url}/doc.md`);
    await installDownloadCapture(page);
    await installClipboardMock(page);
    await startSingleExport(page);
    await waitForExportDialog(page, 12000);
    const dialog = await dialogSnapshot(page);
    t.eq('missing required font surfaces as a font group with approved copy', [
      dialog.subtitle.includes('1 个字体资源'),
      dialog.groups.map((group) => group.title),
      dialog.groups[0]?.paths,
      dialog.groups[0]?.help.includes('原因：导出时无法读取或内嵌正文所需的字体。'),
      dialog.groups[0]?.help.includes('建议：请检查字体资源是否可以访问；继续导出会改用系统字体显示。'),
      dialog.buttons.find(([id]) => id === 'export-confirm-continue')?.[1],
    ], [true, ['未能内嵌的字体（1）'], ['roboto-latin-wght-normal.woff2'], true, true, '跳过并导出']);
    await click(page, '#export-confirm-copy');
    await page.waitFor(`window.__copied.length > 0`, 3000);
    const feedback = await page.evaluate(`window.__copied`);
    t.eq('font feedback uses the content path label and approved help', [
      feedback.includes('【未能内嵌的字体】'),
      feedback.includes('未内嵌内容：\n- roboto-latin-wght-normal.woff2'),
      feedback.includes('未内嵌汇总：1 个字体资源'),
    ], [true, true, true]);
    await click(page, '#export-confirm-continue');
    await waitForDownload(page, 1, 15000);
    const html = await downloadText(page, 0);
    t.eq('export without the required font falls back to system fonts and still downloads', [
      fontFaces(html).length,
      html.includes('data:font/woff2;base64,'),
      (parseRuntimePages(html)?.length || 0) >= 1,
    ], [0, false, true]);
    await page.send('Fetch.disable').catch(() => {});
  });
}

export async function run(t, ctx) {
  await assertExportEmbedPure(t, await loadExportPure(ctx.fixtureTempDir));
  await writeHugeCode(ctx);
  await withServer({ root: ctx.fixtureRoot }, async (server) => {
    await cleanLightExport(t, ctx, server);
    await ctx.withPage(async (page) => { await darkMossAndPlain(t, ctx, page, server); });
    await rawExport(t, ctx, server);
    await htmlPageExport(t, ctx, server);
    await missingMediaExport(t, ctx, server);
    await externalImages(t, ctx, server);
    await hugeCodeExport(t, ctx, server);
    await fontFailureExport(t, ctx, server);
  });
  await budgetExport(t, ctx);
}
