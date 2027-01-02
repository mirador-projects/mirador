// PLG-09 browser scenarios: formatter selection, external-first fallback,
// standard-output adoption and failure recovery. Kept in a `_` helper so
// tests/integration/plugins/format.mjs stays under the test-file budget.
// There is no content-preservation gate and no conservative layout fallback:
// successful formatter output is adopted directly; only parse/tool failures
// keep the original and open the short failure dialog.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { REPO, withServer } from '../../support/harness.mjs';
import {
  clickFormat,
  formatFetchLog,
  formattedText,
  installFetchLog,
  installWorkerLog,
  makeDir,
  sourceFormatAttrs,
  stripSpace,
  waitFormatted,
  workerLog,
  writeExecutable,
  writeManifest,
  writeUnitSettings,
} from './_support.mjs';

const CONTENT_FAILURE_FRAGMENT = '改写文件内容';
const KEEP_ORIGINAL_FRAGMENT = '已保留原文';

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

async function sourceText(page) {
  return page.evaluate("document.querySelector('.source-wrap:not(.source-format-view) .source .code code, .source-wrap:not(.source-format-view) .source-chunk .code code')?.textContent || ''");
}

function assertNoContentFailure(t, label, text) {
  t.excludes(`${label} never shows the removed content-failure copy`, text, CONTENT_FAILURE_FRAGMENT);
  t.excludes(`${label} never shows the removed keep-original copy`, text, KEEP_ORIGINAL_FRAGMENT);
}

export async function runPlg09ServerScenarios(t, ctx, { tmp, root }) {
  // Server A: a manifest formatter returns content-changing JS output. The
  // content gate is gone, so every output is adopted directly, including
  // semicolons, quotes, parentheses, comment reflow, literals and reordering.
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
  *) /bin/cat;;
esac`,
  );
  await writeManifest(pluginsA, 'mutfmt.toml', {
    id: 'mutfmt', name: 'Mutation Formatter', extensions: ['js'],
    command: 'bin/mutfmt', args: ['{filename}'],
  });
  const mutations = [
    ['semi.js', 'const x = 1\n', 'const x = 1;'],
    ['quote.js', 'const s = "hi";\n', "const s = 'hi';"],
    ['comma.js', 'const a = [1, 2];\n', 'const a = [1, 2,];'],
    ['paren.js', 'const y = a + b;\n', 'const y = (a + b);'],
    ['comment.js', '// hello world\nconst x = 1;\n', '// hello\n// world\nconst x = 1;'],
    ['literal.js', 'const n = 1.0;\n', 'const n = 1;'],
    ['reorder.js', 'const a = 1;\nconst b = 2;\n', 'const b = 2;\nconst a = 1;'],
  ];
  await withServer(
    { root, configDir: configA, env: { PATH: join(tmp, 'empty') }, unitName: 'plg09a', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        for (const [file, original, expected] of mutations) {
          await page.goto(`${server.url}/mut/${file}`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const attrs = sourceFormatAttrs(await page.html());
          t.eq(`${file} external manifest is the primary candidate`, [attrs?.provider, attrs?.candidates[0]?.provider, attrs?.candidates[1]?.provider], ['plugin-mutfmt', 'plugin-mutfmt', 'prettier-babel']);
          t.eq(`${file} all candidates use the clike family`, [attrs?.family, ...attrs.candidates.map((item) => item.family)], ['clike', 'clike', 'clike']);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq(`${file} content-changing output is adopted`, await waitFormatted(page, 6000), true);
          t.eq(`${file} formatted view equals the formatter output`, await formattedText(page), expected);
          t.eq(`${file} opens no failure dialog`, await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
          t.eq(`${file} shows no failure toast`, await page.evaluate("document.getElementById('mirador-toast') === null"), true);
          t.eq(`${file} never shows the removed content-failure copy`, await page.evaluate("document.body.innerText.includes('改写文件内容')"), false);
          const requests = await formatFetchLog(page);
          t.eq(`${file} primary external candidate is requested once by name`, [requests.length, requests[0]?.body.includes('"provider":"plugin-mutfmt"')], [1, true]);
          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
          t.eq(`${file} original source bytes stay untouched`, stripSpace(await sourceText(page)), stripSpace(original));
          await clickFormat(page);
          t.eq(`${file} cached formatted result is reused`, await waitFormatted(page, 4000), true);
          t.eq(`${file} cached result is stable`, await formattedText(page), expected);
          t.eq(`${file} cached toggle issues no new request`, (await formatFetchLog(page)).length, 1);
          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
        }
      });
    },
  );

  // Server B: an external candidate that fails does not block the built-in
  // fallback. When every candidate fails, the first classified failure stays.
  const configB = join(tmp, 'config-b');
  const binB = join(tmp, 'bin-b');
  await makeDir(binB);
  await writeExecutable(
    join(binB, 'biome'),
    "#!/bin/sh\n/bin/cat >/dev/null\nprintf 'error: unexpected token' >&2\nexit 2",
  );
  await withServer(
    { root, configDir: configB, env: { PATH: binB }, unitName: 'plg09b', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        await page.goto(`${server.url}/fallback.js`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const attrs = sourceFormatAttrs(await page.html());
        t.eq('fallback.js external system candidate is primary', [attrs?.provider, attrs?.candidates.map((item) => item.provider)], ['system-biome', ['system-biome', 'prettier-babel']]);
        t.eq('fallback.js candidates share the clike family', [attrs?.family, ...attrs.candidates.map((item) => item.family)], ['clike', 'clike', 'clike']);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('failed external candidate falls back to built-in prettier', await waitFormatted(page, 9000), true);
        const text = await formattedText(page);
        t.includes('built-in fallback output is shown', text, 'console.log(items);');
        t.eq('fallback success shows no failure dialog', await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
        t.eq('fallback success shows no failure toast', await page.evaluate("document.getElementById('mirador-toast') === null"), true);
        const requests = await formatFetchLog(page);
        t.eq('fallback tries the external candidate once before the browser worker', [requests.length, requests[0]?.body.includes('"provider":"system-biome"')], [1, true]);

        // bad.json fails in the external candidate and in the built-in parser:
        // the dialog reports the first failure and keeps the original visible.
        await page.goto(`${server.url}/bad.json`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const badAttrs = sourceFormatAttrs(await page.html());
        t.eq('bad json external candidate is primary', [badAttrs?.provider, badAttrs?.candidates.map((item) => item.provider)], ['system-biome-json', ['system-biome-json', 'prettier-json']]);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('all-candidates-fail opens the failure dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 9000), true);
        const failure = await dialogState(page);
        t.eq('all-candidates-fail reports the first parse failure', failure.desc, '当前格式化器无法解析这个文件。');
        t.eq('all-candidates-fail keeps only 确定 focused', [failure.buttons, failure.focused, failure.conservative], [[['keep', '确定']], 'keep', false]);
        t.eq('all-candidates-fail keeps the original visible', [failure.view, failure.originalVisible, failure.formatted], [false, true, '']);
        assertNoContentFailure(t, 'all-candidates-fail', failure.text);
        t.eq('all-candidates-fail issues only the external request', (await formatFetchLog(page)).length, 1);
        await closeDialog(page);
      });
    },
  );

  // Server C: tool failures offer only 确定, keep the original and retry.
  // Prettier is disabled so the failing manifest is the only candidate.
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
        const recoverAttrs = sourceFormatAttrs(await page.html());
        t.eq('recover.rs exposes only the external manifest candidate', [recoverAttrs?.provider, recoverAttrs?.candidates.map((item) => item.provider)], ['plugin-failonce', ['plugin-failonce']]);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('failing rs formatter opens dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
        const failure = await dialogState(page);
        t.eq('failure message is product classified', failure.desc, '格式化器没有返回结果。');
        t.eq('failure dialog offers only 确定', failure.buttons, [['keep', '确定']]);
        t.eq('failure dialog focuses 确定', failure.focused, 'keep');
        t.eq('failure dialog has no conservative action', failure.conservative, false);
        assertNoContentFailure(t, 'recover.rs failure', failure.text);
        t.eq('failure keeps original visible', [failure.originalVisible, failure.view, failure.formatted], [true, false, '']);
        t.excludes('failure hides raw stderr', failure.text, 'SECRET-TOKEN');
        t.excludes('failure hides tool name', failure.text, 'rustfmt exploded');
        t.includes('failure dialog offers keep', failure.text, '确定');
        const closedRecover = await closeDialog(page);
        t.eq('closing failure dialog succeeds', closedRecover, true);
        t.eq('focus returns to format button after keep', await page.waitFor("document.activeElement?.id === 'format-toggle'", 2000), true);
        await clickFormat(page);
        t.eq('retry succeeds after one-off failure', await waitFormatted(page, 6000), true);
        const recovered = await formattedText(page);
        t.eq('retry output is the manifest formatted source', stripSpace(recovered), stripSpace('fn main() {\n    println!("recover");\n}\n'));
        t.eq('retry issued a second request', (await formatFetchLog(page)).length, 2);

        // Always-failing css/shell manifests: no built-in fallback is left
        // because Prettier is disabled; the original stays and only 确定 is offered.
        for (const [file, label, provider] of [['fail.css', 'css', 'plugin-failcss'], ['fail.sh', 'shell', 'plugin-failsh']]) {
          await page.goto(`${server.url}/${file}`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const attrs = sourceFormatAttrs(await page.html());
          t.eq(`${label} exposes only the external manifest candidate when prettier is disabled`, [attrs?.provider, attrs?.candidates.map((item) => item.provider)], [provider, [provider]]);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq(`failing ${label} opens dialog`, await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 6000), true);
          const state = await dialogState(page);
          t.eq(`${label} failure message is product classified`, state.desc, '格式化器没有返回结果。');
          t.eq(`${label} failure offers only 确定`, state.buttons, [['keep', '确定']]);
          t.eq(`${label} failure focuses 确定`, state.focused, 'keep');
          t.eq(`${label} failure has no conservative action`, state.conservative, false);
          assertNoContentFailure(t, `${label} failure`, state.text);
          t.eq(`${label} failure keeps original visible`, [state.originalVisible, state.view, state.formatted], [true, false, '']);
          t.excludes(`${label} failure hides raw stderr`, state.text, 'SECRET-TOKEN');
          t.eq(`${label} failure issues one request`, (await formatFetchLog(page)).length, 1);
          const closed = await closeDialog(page);
          t.eq(`${label} closes the failure dialog`, closed, true);
          t.eq(`${label} failure keeps original source after closing`, await page.evaluate("!!document.querySelector('.source-format-view') === false && document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false"), true);
        }
      });
    },
  );

  // Server D: parse failures and real built-in Prettier output. Standard
  // formatting rewrites (Markdown markers, properties separator, CSS
  // semicolon, JS quotes/semicolons) are adopted directly with no dialog.
  const configD = join(tmp, 'config-d');
  await makeDir(configD);
  const buildSource = await readFile(join(REPO, 'web/build.mjs'), 'utf8');
  await writeFile(join(root, 'build.mjs'), buildSource);
  const standard = [
    ['format/notes.md?raw=1', 'format/notes.md', 'prettier-markdown', 'markdown', '# Format Notes\n\nIntro with **bold** and _emphasis_.\n\n- item one\n- item two\n\n```js\nfunction demo(){return 1}\n```\n\n| a   | b   |\n| --- | --- |\n| 1   | 2   |', ['**bold**', '- item one', '```js', '| a   | b   |'], ['__bold__', '* item one', '~~~'], ['__bold__', '* item one', '~~~js']],
    ['format/app.env', 'format/app.env', 'prettier-dot-properties', 'properties', 'APP_NAME = mirador\nAPP_PORT = 8000\nAPP_DEBUG = false', ['APP_PORT = 8000'], ['APP_PORT: 8000'], ['APP_PORT: 8000']],
    ['format/styles.css', 'format/styles.css', 'prettier-css', 'css', '.a {\n  color: red;\n  background: blue;\n}', ['background: blue;'], ['background:blue'], ['.a{color:red;background:blue}']],
    ['format/quotes.js', 'format/quotes.js', 'prettier-babel', 'clike', 'const a = "one";\nconst b = "two";', ['const a = "one";'], ["'one'"], ["const a = 'one';"]],
    ['format/semi.js', 'format/semi.js', 'prettier-babel', 'clike', 'const x = 1;\nconst y = 2;', ['const x = 1;'], ['const x = 1\n'], ['const x = 1\nconst y = 2;']],
  ];
  await withServer(
    { root, configDir: configD, env: { PATH: join(tmp, 'empty') }, unitName: 'plg09d', noSettings: true },
    async (server) => {
      await ctx.withPage(async (page) => {
        // Malformed JSON reaches the Prettier worker, which fails to parse.
        await page.goto(`${server.url}/bad.json`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const badAttrs = sourceFormatAttrs(await page.html());
        t.eq('bad json uses built-in prettier with json family', [badAttrs?.provider, badAttrs?.family, badAttrs?.candidates[0]?.family], ['prettier-json', 'json', 'json']);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('worker parse failure opens dialog', await page.waitFor("document.getElementById('format-failure-dialog')?.open === true", 9000), true);
        const parseFailure = await dialogState(page);
        t.eq('worker parse failure message is product copy', parseFailure.desc, '当前格式化器无法解析这个文件。');
        t.eq('worker parse failure offers only 确定', [parseFailure.buttons, parseFailure.focused, parseFailure.conservative], [[['keep', '确定']], 'keep', false]);
        t.eq('worker parse failure keeps original', [parseFailure.originalVisible, parseFailure.view, parseFailure.formatted], [true, false, '']);
        assertNoContentFailure(t, 'bad.json parse failure', parseFailure.text);
        t.eq('worker parse failure never calls the server endpoint', (await formatFetchLog(page)).length, 0);
        await closeDialog(page);

        // Standard formatting output is adopted directly: no content gate.
        for (const [url, file, provider, family, expected, must, mustNot, originalMust] of standard) {
          await page.goto(`${server.url}/${url}`);
          await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
          const attrs = sourceFormatAttrs(await page.html());
          t.eq(`${file} uses built-in prettier with the ${family} family`, [attrs?.provider, attrs?.family, ...attrs.candidates.map((item) => item.family)], [provider, family, family]);
          await installWorkerLog(page);
          await installFetchLog(page);
          await clickFormat(page);
          t.eq(`${file} standard formatting succeeds`, await waitFormatted(page, 10000), true);
          const text = await formattedText(page);
          t.eq(`${file} formatted view adopts the formatter output`, text, expected);
          for (const needle of must) t.includes(`${file} formatted output includes ${needle}`, text, needle);
          for (const needle of mustNot) t.excludes(`${file} formatted output no longer contains ${needle}`, text, needle);
          t.eq(`${file} opens no failure dialog`, await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
          t.eq(`${file} shows no failure toast`, await page.evaluate("document.getElementById('mirador-toast') === null"), true);
          t.eq(`${file} never shows the removed content-failure copy`, await page.evaluate("document.body.innerText.includes('改写文件内容')"), false);
          t.eq(`${file} formats through the built-in core worker`, [(await workerLog(page))[0]?.url.includes('formatworker-core.js'), (await formatFetchLog(page)).length], [true, 0]);
          await clickFormat(page);
          await page.waitFor("document.querySelector('.source-format-view') === null", 3000);
          const original = await sourceText(page);
          for (const needle of originalMust) t.includes(`${file} original source stays unformatted (${needle})`, original, needle);
        }

        // Mixed trailing-comma JS (web/build.mjs) keeps its es5 style via the
        // single source-style candidate and is formatted by the core worker.
        await page.goto(`${server.url}/build.mjs`);
        await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
        const buildAttrs = sourceFormatAttrs(await page.html());
        t.eq('build.mjs uses built-in prettier with clike family', [buildAttrs?.provider, buildAttrs?.family, buildAttrs?.candidates.map((item) => item.provider)], ['prettier-babel', 'clike', ['prettier-babel']]);
        await installWorkerLog(page);
        await installFetchLog(page);
        await clickFormat(page);
        t.eq('build.mjs formats through prettier', await waitFormatted(page, 9000), true);
        const buildText = await formattedText(page);
        t.eq('build.mjs formatted import stays on one line', buildText.startsWith("import { build, transform } from 'esbuild';\n"), true);
        t.includes('build.mjs mixed trailing-comma plugins array is formatted by prettier', buildText, "plugins: [\n      {\n        name: 'prettier-node-to-standalone',");
        t.includes('build.mjs prefers its es5 trailing commas over removing them', buildText, "  target: ['chrome111'],\n  outdir,\n  entryNames: 'app',");
        t.eq('build.mjs formatting opens no failure dialog', await page.evaluate("document.getElementById('format-failure-dialog') === null"), true);
        t.eq('build.mjs formatting shows no content-failure copy', await page.evaluate("document.body.innerText.includes('改写文件内容')"), false);
        t.eq('build.mjs formatting never calls the server endpoint', (await formatFetchLog(page)).length, 0);
      });
    },
  );
}
