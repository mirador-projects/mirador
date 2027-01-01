// PLG-09 browser scenarios: mutated system candidates, content-failure
// semantics, fallback chain, recovery and worker parse failure. Kept in a `_`
// helper so tests/integration/plugins/format.mjs stays under the test-file
// budget. There is no conservative layout fallback: rejected candidates keep
// the original and report a content failure.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { REPO, withServer } from '../../support/harness.mjs';
import {
  clickFormat,
  formatFetchLog,
  formattedText,
  installFetchLog,
  makeDir,
  sourceFormatAttrs,
  stripSpace,
  waitFormatted,
  writeExecutable,
  writeManifest,
  writeUnitSettings,
} from './_support.mjs';

const CONTENT_FAILURE_MESSAGE = '格式化结果会改写文件内容，已保留原文。';

async function dialogState(page) {
  return page.evaluate(`(() => {
    const dialog = document.getElementById('format-failure-dialog');
    const original = document.querySelector('.source-wrap:not(.source-format-view)');
    const button = document.getElementById('format-toggle');
    return {
      open: dialog?.open === true,
      title: dialog?.querySelector('#format-failure-title')?.textContent || '',
      desc: dialog?.querySelector('#format-failure-desc')?.textContent || '',
      buttons: Array.from(dialog?.querySelectorAll('.format-failure-actions button') || []).map((entry) => [entry.dataset.formatFailure, entry.textContent]),
      focused: document.activeElement?.dataset?.formatFailure || '',
      conservative: !!dialog?.querySelector('[data-format-failure="conservative"]'),
      text: dialog?.textContent || '',
      view: !!document.querySelector('.source-format-view'),
      originalHidden: original?.hidden === true,
      originalVisible: original?.hidden === false,
      originalText: original?.querySelector('.source .code code, .source-chunk .code code')?.textContent || '',
      formatted: document.body.dataset.sourceFormatted || '',
      label: button?.querySelector('span:not(.icon)')?.textContent || '',
    };
  })()`);
}

async function closeDialog(page) {
  await page.evaluate(`document.querySelector('[data-format-failure="keep"]').click()`);
  return page.waitFor("document.getElementById('format-failure-dialog') === null", 3000);
}

function assertContentFailure(t, label, info) {
  t.eq(`${label} opens the failure dialog`, info.open, true);
  t.eq(`${label} uses product title`, info.title, '格式化未完成');
  t.eq(`${label} explains the content was kept`, info.desc, CONTENT_FAILURE_MESSAGE);
  t.eq(`${label} offers only 确定`, info.buttons, [['keep', '确定']]);
  t.eq(`${label} focuses 确定`, info.focused, 'keep');
  t.eq(`${label} has no conservative action`, info.conservative, false);
  t.eq(`${label} creates no formatted view`, info.view, false);
  t.eq(`${label} keeps the original visible`, [info.originalVisible, info.originalHidden, info.formatted, info.label], [true, false, '', '格式化']);
}

export async function runPlg09ServerScenarios(t, ctx, { tmp, root }) {
  const buildSource = await readFile(join(REPO, 'web/build.mjs'), 'utf8');
  await writeFile(join(root, 'build.mjs'), buildSource);

  // Server A: mutated system candidates either pass the content gate (a JS
  // trailing comma) or keep the original and report a content failure.
  const configA = join(tmp, 'config-a');
  const pluginsA = join(configA, 'plugins');
  await writeExecutable(
    join(pluginsA, 'bin', 'mutfmt'),
    `#!/bin/sh
case "$1" in
  semi.js) /bin/cat >/dev/null; printf 'const x = 1;\\n';;
  quote.js) /bin/cat >/dev/null; printf "const s = 'hi';\\n";;
  comma.js) /bin/cat >/dev/null; printf 'const a = [1, 2,];\\n';;
  paren.js) /bin/cat >/dev/null; printf 'const y = (a + b);\\n';;
  comment.js) /bin/cat >/dev/null; printf '// hello\\n// world\\nconst x = 1;\\n';;
  literal.js) /bin/cat >/dev/null; printf 'const n = 1;\\n';;
  reorder.js) /bin/cat >/dev/null; printf 'const b = 2;\\nconst a = 1;\\n';;
esac`,
  );
  await writeManifest(pluginsA, 'mutfmt.toml', {
    id: 'mutfmt', name: 'Mutation Formatter', extensions: ['js'],
    command: 'bin/mutfmt', args: ['{filename}'],
  });
  await writeUnitSettings(configA, 'mut', [['format-prettier', false]]);
  const mutations = [
    ['semi.js', 'const x = 1\n'],
    ['quote.js', 'const s = "hi";\n'],
    ['comma.js', 'const a = [1, 2];\n'],
    ['paren.js', 'const y = a + b;\n'],
    ['comment.js', '// hello world\nconst x = 1;\n'],
    ['literal.js', 'const n = 1.0;\n'],
    ['reorder.js', 'const a = 1;\nconst b = 2;\n'],
  ];
  await withServer(
    { root, configDir: configA, env: { PATH: join(tmp, 'empty') }, unitName: 'mut', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        for (const [file, original] of mutations) {
          const commaAccepted = file === 'comma.js';
          await page.goto(`${server.url}/mut/${file}`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const attrs = sourceFormatAttrs(await page.html());
          t.eq(`${file} uses manifest candidate with clike family`, [attrs?.provider, attrs?.family, attrs?.candidates[0]?.family], ['plugin-mutfmt', 'clike', 'clike']);
          await installFetchLog(page);
          await clickFormat(page);
          if (commaAccepted) {
            t.eq(`${file} shows a formatted view (JS trailing comma accepted)`, await waitFormatted(page, 6000), true);
            t.includes(`${file} accepted trailing comma output is delivered`, await formattedText(page), 'const a = [1, 2,];');
            t.eq(`${file} opens no failure dialog`, await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
            t.eq(`${file} issues one format request`, (await formatFetchLog(page)).length, 1);
            const first = stripSpace(await formattedText(page));
            t.eq(`${file} accepted mutation is not reverted to original`, first !== stripSpace(original), true);
            // Toggle off/on is cached and idempotent.
            await clickFormat(page);
            await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
            await clickFormat(page);
            await waitFormatted(page, 4000);
            t.eq(`${file} cached result is stable`, stripSpace(await formattedText(page)), first);
            t.eq(`${file} cached toggle issues no new request`, (await formatFetchLog(page)).length, 1);
            await clickFormat(page);
            await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
            continue;
          }
          t.eq(`${file} rejected mutation opens the failure dialog`, await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
          const info = await dialogState(page);
          assertContentFailure(t, file, info);
          t.eq(`${file} keeps the original source unchanged`, stripSpace(info.originalText), stripSpace(original));
          t.eq(`${file} failure issues one format request`, (await formatFetchLog(page)).length, 1);
          t.eq(`${file} failure shows no toast`, await page.evaluate("document.getElementById('mirador-toast') === null"), true);
          const closed = await closeDialog(page);
          t.eq(`${file} closes the failure dialog via 确定`, closed, true);
          t.eq(`${file} closing the dialog returns focus to format button`, await page.waitFor("document.activeElement?.id === 'format-toggle'", 2000), true);
          t.eq(`${file} failed attempt keeps the original after closing`, await page.evaluate("document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false && !!document.querySelector('.source-format-view') === false"), true);
          // Failure is not cached: retry runs the formatter again and keeps the original again.
          await clickFormat(page);
          t.eq(`${file} retry after content failure opens the dialog again`, await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
          const retryInfo = await dialogState(page);
          t.eq(`${file} retry keeps the content-failure message`, retryInfo.desc, CONTENT_FAILURE_MESSAGE);
          t.eq(`${file} retry issues a fresh request`, (await formatFetchLog(page)).length, 2);
          await closeDialog(page);
          t.eq(`${file} retry leaves the original visible`, await page.evaluate("document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false && !!document.querySelector('.source-format-view') === false"), true);
        }
      });
    },
  );

  // Server B: a content-changing system candidate falls through to Prettier.
  const configB = join(tmp, 'config-b');
  const binB = join(tmp, 'bin-b');
  await makeDir(binB);
  await writeExecutable(
    join(binB, 'biome'),
    "#!/bin/sh\n/bin/cat\nprintf '\\n/* BAD biome */\\n'",
  );
  await withServer(
    { root, configDir: configB, env: { PATH: binB }, unitName: 'plg09b', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/fallback.js`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const attrs = sourceFormatAttrs(await page.html());
        t.eq('system candidate is primary for fallback.js', attrs?.provider, 'system-biome');
        t.eq('fallback.js uses the clike family for every candidate', [attrs?.family, attrs?.candidates[0]?.family, attrs?.candidates[1]?.family], ['clike', 'clike', 'clike']);
        t.eq('fallback chain has prettier as second candidate', attrs?.candidates.map((c) => c.provider), ['system-biome', 'prettier-babel']);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('content-changing primary falls through to prettier', await waitFormatted(page, 9000), true);
        const text = await formattedText(page);
        t.excludes('rejected system output is never shown', text, 'BAD');
        t.includes('prettier fallback output is shown', text, 'console.log(items);');
        t.eq('fallback success shows no failure toast', await page.evaluate("document.getElementById('mirador-toast') === null"), true);
        t.eq('fallback success shows no failure dialog', await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
        t.eq('fallback candidate issues only the system request once', (await formatFetchLog(page)).length, 1);
      });
    },
  );

  // Server C: failure dialog offers only 确定, keeps the original and retries.
  const configC = join(tmp, 'config-c');
  const pluginsC = join(configC, 'plugins');
  const onceMarker = join(tmp, 'fail-once.marker');
  await writeExecutable(
    join(pluginsC, 'bin', 'failonce'),
    `#!/bin/sh
if [ -f "${onceMarker}" ]; then
  printf '\\n'; /bin/cat
else
  : > "${onceMarker}"
  /bin/cat >/dev/null
  printf 'rustfmt exploded SECRET-TOKEN' >&2
  exit 2
fi`,
  );
  await writeExecutable(
    join(pluginsC, 'bin', 'failcss'),
    "#!/bin/sh\n/bin/cat >/dev/null\nprintf 'cssfmt exploded SECRET-TOKEN' >&2\nexit 2",
  );
  await writeExecutable(
    join(pluginsC, 'bin', 'failsh'),
    "#!/bin/sh\n/bin/cat >/dev/null\nprintf 'shfmt exploded SECRET-TOKEN' >&2\nexit 2",
  );
  await writeManifest(pluginsC, 'failonce.toml', {
    id: 'failonce', name: 'Fail Once', extensions: ['rs'], command: 'bin/failonce',
  });
  await writeManifest(pluginsC, 'failcss.toml', {
    id: 'failcss', name: 'Fail CSS', extensions: ['css'], command: 'bin/failcss',
  });
  await writeManifest(pluginsC, 'failsh.toml', {
    id: 'failsh', name: 'Fail Shell', extensions: ['sh'], command: 'bin/failsh',
  });
  await writeUnitSettings(configC, 'plg09c', [['format-prettier', false]]);
  await withServer(
    { root, configDir: configC, env: { PATH: join(tmp, 'empty') }, unitName: 'plg09c', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        // Failure -> keep -> focus -> retry succeeds.
        await page.goto(`${server.url}/recover.rs`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('failing rs formatter opens dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
        const failure = await dialogState(page);
        t.eq('failure message is product classified', failure.desc, '格式化器没有返回结果。');
        t.eq('failure dialog offers only 确定', failure.buttons, [['keep', '确定']]);
        t.eq('failure dialog focuses 确定', failure.focused, 'keep');
        t.eq('failure dialog has no conservative action', failure.conservative, false);
        t.eq('failure keeps original visible', [failure.originalVisible, failure.view], [true, false]);
        t.excludes('failure hides raw stderr', failure.text, 'SECRET-TOKEN');
        t.excludes('failure hides tool name', failure.text, 'rustfmt exploded');
        t.includes('failure dialog offers keep', failure.text, '确定');
        const closedRecover = await closeDialog(page);
        t.eq('closing failure dialog succeeds', closedRecover, true);
        t.eq('focus returns to format button after keep', await page.waitFor("document.activeElement?.id === 'format-toggle'", 2000), true);
        await clickFormat(page);
        t.eq('retry succeeds after one-off failure', await waitFormatted(page, 6000), true);
        const recovered = await formattedText(page);
        t.eq('retry output is whitespace-only formatted source', stripSpace(recovered), stripSpace('fn main() {\n    println!("recover");\n}\n'));
        t.eq('retry issued a second request', (await formatFetchLog(page)).length, 2);

        // Always-failing css/shell manifests keep the original; only 确定 is offered.
        for (const [file, label] of [['fail.css', 'css'], ['fail.sh', 'shell']]) {
          await page.goto(`${server.url}/${file}`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq(`failing ${label} opens dialog`, await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
          const state = await dialogState(page);
          t.eq(`${label} failure message is product classified`, state.desc, '格式化器没有返回结果。');
          t.eq(`${label} failure offers only 确定`, state.buttons, [['keep', '确定']]);
          t.eq(`${label} failure focuses 确定`, state.focused, 'keep');
          t.eq(`${label} failure has no conservative action`, state.conservative, false);
          t.eq(`${label} failure keeps original visible`, [state.originalVisible, state.view], [true, false]);
          t.excludes(`${label} failure hides raw stderr`, state.text, 'SECRET-TOKEN');
          t.eq(`${label} failure issues one request`, (await formatFetchLog(page)).length, 1);
          const closed = await closeDialog(page);
          t.eq(`${label} closes the failure dialog`, closed, true);
          t.eq(`${label} failure keeps original source after closing`, await page.evaluate("!!document.querySelector('.source-format-view') === false && document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false"), true);
        }
      });
    },
  );

  // Server D: malformed JSON reaches the Prettier worker, which fails to parse.
  const configD = join(tmp, 'config-d');
  await makeDir(configD);
  await withServer(
    { root, configDir: configD, env: { PATH: join(tmp, 'empty') }, unitName: 'plg09d', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/bad.json`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const attrs = sourceFormatAttrs(await page.html());
        t.eq('bad json uses built-in prettier with json family', [attrs?.provider, attrs?.family, attrs?.candidates[0]?.family], ['prettier-json', 'json', 'json']);
        await clickFormat(page);
        t.eq('worker parse failure opens dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 9000), true);
        const parseFailure = await dialogState(page);
        t.eq('worker parse failure message is product copy', parseFailure.desc, '当前格式化器无法解析这个文件。');
        t.eq('worker parse failure offers only 确定', [parseFailure.buttons, parseFailure.focused, parseFailure.conservative], [[['keep', '确定']], 'keep', false]);
        t.eq('worker parse failure keeps original', [parseFailure.originalVisible, parseFailure.view], [true, false]);
        await closeDialog(page);

        // Mixed trailing-comma JS (web/build.mjs) must use Prettier output.
        await page.goto(`${server.url}/build.mjs`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const buildAttrs = sourceFormatAttrs(await page.html());
        t.eq('build.mjs uses built-in prettier with clike family', [buildAttrs?.provider, buildAttrs?.family], ['prettier-babel', 'clike']);
        await clickFormat(page);
        t.eq('build.mjs formats through prettier', await waitFormatted(page, 9000), true);
        const buildText = await formattedText(page);
        t.eq('build.mjs formatted import stays on one line', buildText.startsWith("import { build, transform } from 'esbuild';\n"), true);
        t.includes('build.mjs mixed trailing-comma plugins array is formatted by prettier', buildText, "plugins: [\n      {\n        name: 'prettier-node-to-standalone',");
        t.includes('build.mjs prefers its es5 trailing commas over removing them', buildText, "  target: ['chrome111'],\n  outdir,\n  entryNames: 'app',");
        t.eq('build.mjs formatting opens no failure dialog', await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
      });
    },
  );
}
