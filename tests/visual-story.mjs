#!/usr/bin/env node
// Capture representative screenshots and terminal output for acceptance
// evidence. Uses only this repository's real binary, real browser and temp
// data; does not depend on old fixtures.
//
// Usage:
//   node tests/visual-story.mjs --out docs/testing/evidence/2026-12-26/feature-rebuild
//   node tests/visual-story.mjs            # writes to a temp directory and prints it
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REPO,
  launchBrowser,
  newGlobalSettingsLink,
  newSettingsLink,
  runPty,
  startServer,
} from './support/harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex >= 0
  ? process.argv[outIndex + 1]
  : await mkdtemp(join(tmpdir(), 'mirador-visual-'));

const guide = `# 指南标题

这一段用来展示正文排版、引用块与行内代码，例如 \`mirador run docs\`。

## 第一节

- 目录浏览
- Markdown 预览
- 源码查看

> 只读、离线、单文件的目录浏览服务器。

## 第二节

| 能力 | 说明 |
|---|---|
| 搜索 | 文件夹名、文件名与正文 |
| 导出 | PNG、PDF、HTML 与离线包 |

\`\`\`rust
fn main() {
    println!("hello mirador");
}
\`\`\`

![图示](media/card.svg)
`;

const sample = Array.from({ length: 36 }, (_, index) => `fn line_${index + 1}() -> usize { ${index + 1} }`).join('\n');

async function createRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'mirador-visual-root-'));
  await mkdir(join(dir, 'docs', 'media'), { recursive: true });
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, 'empty'), { recursive: true });
  await writeFile(join(dir, 'docs', 'guide.md'), guide);
  await writeFile(
    join(dir, 'docs', 'media', 'card.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120"><rect width="320" height="120" rx="16" fill="#dde5f0"/><text x="160" y="68" text-anchor="middle" font-size="24" fill="#37475a">mirador</text></svg>\n',
  );
  await writeFile(join(dir, 'src', 'sample.rs'), `${sample}\n`);
  await writeFile(join(dir, 'notes.txt'), 'mirador 搜索示例：只读、离线、单文件。\n第二行内容。\n');
  return dir;
}

async function settled(page) {
  await page.waitFor('document.readyState === "complete"', 8000);
  await page.evaluate('document.fonts.ready.then(() => true)').catch(() => {});
  await page.waitFor("window.__miradorIslands === undefined || window.__miradorIslands.errors.length === 0 || document.readyState === 'complete'", 3000).catch(() => {});
}

async function shot(browser, name, url, { width = 1440, height = 900, ready = null } = {}) {
  const page = await browser.openPage();
  try {
    await page.setViewport(width, height);
    await page.goto(url);
    await settled(page);
    if (ready) await page.waitFor(ready, 5000);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await page.screenshot(join(outDir, name));
    return await page.evaluate('({title: document.title, errors: window.__miradorIslands?.errors || [], url: location.href})');
  } finally {
    await page.close();
  }
}

const root = await createRoot();
await mkdir(outDir, { recursive: true });
const results = [];
const server = await startServer({ root, unitName: 'visual-unit' });
let browser;
try {
  browser = await launchBrowser();
  results.push(['directory-1440', await shot(browser, 'directory-1440.png', `${server.url}/`)]);
  results.push(['document-1440', await shot(browser, 'document-1440.png', `${server.url}/docs/guide.md`, { ready: 'document.querySelector("#toc-rail")' })]);
  results.push(['document-390', await shot(browser, 'document-390.png', `${server.url}/docs/guide.md`, { width: 390, height: 844, ready: 'document.querySelector("#toc-rail")' })]);
  results.push(['source-1440', await shot(browser, 'source-1440.png', `${server.url}/src/sample.rs`, { ready: 'document.querySelector(".source-wrap")' })]);
  results.push(['search-1440', await shot(browser, 'search-1440.png', `${server.url}/search?__mirador=search&q=mirador`)]);
  results.push(['empty-1440', await shot(browser, 'empty-1440.png', `${server.url}/empty/`)]);
  results.push(['error-404', await shot(browser, 'error-404.png', `${server.url}/missing-file.md`)]);

  const settingsLink = newSettingsLink(server);
  results.push(['settings-run-1440', await shot(browser, 'settings-run-1440.png', settingsLink, { ready: 'document.querySelector("#settings-page")' })]);
  const globalLink = newGlobalSettingsLink(server);
  results.push(['settings-global-1440', await shot(browser, 'settings-global-1440.png', globalLink, { ready: 'document.querySelector("#settings-page")' })]);

  for (const cols of [120, 80, 60, 40]) {
    const run = runPty(server.binary, ['instances'], {
      cols,
      env: { MIRADOR_CONFIG_DIR: server.configDir },
    });
    await writeFile(join(outDir, `instances-${cols}.txt`), run.text);
  }
  const tsv = spawnSync(server.binary, ['instances'], {
    env: { ...process.env, MIRADOR_CONFIG_DIR: server.configDir },
    encoding: 'utf8',
  });
  const json = spawnSync(server.binary, ['instances', '--json'], {
    env: { ...process.env, MIRADOR_CONFIG_DIR: server.configDir },
    encoding: 'utf8',
  });
  await writeFile(join(outDir, 'instances.tsv'), tsv.stdout);
  await writeFile(join(outDir, 'instances.json'), json.stdout);
  await writeFile(
    join(outDir, 'manifest.json'),
    `${JSON.stringify({
      generated_for: '2026-12-26 feature-dimension rebuild',
      repo: REPO,
      pages: Object.fromEntries(results),
      terminal: ['instances-120.txt', 'instances-80.txt', 'instances-60.txt', 'instances-40.txt', 'instances.tsv', 'instances.json'],
    }, null, 2)}\n`,
  );
  const bad = results.flatMap(([name, result]) => (result.errors || []).map((error) => `${name}: ${error}`));
  if (bad.length) {
    console.error(`visual story island errors:\n${bad.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(`visual story: ${results.length} screenshots + terminal outputs -> ${outDir}`);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  await server.stop();
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
