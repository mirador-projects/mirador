// RUN-11: multi-root `--root` syntax, `[roots]` persistence, strict loading
// and `--from` multi-root copy/override. Uses the real binary, real config
// dirs and real HTTP.
import { spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  existsSync,
  freePort,
  nonLoopbackIPv4s,
  readRecords,
  readSettings,
  realpath,
  runCli,
  spawnCli,
  startRun,
  stopChild,
  waitFor,
} from './_runtime-helpers.mjs';

function tsvRowFor(stdout, unit) {
  const lines = stdout.trimEnd().split('\n');
  const cells = lines.slice(1).map((line) => line.split('\t'));
  return cells.find((row) => row[0] === unit) || [];
}

export const feature = {
  id: 'RUN-11',
  title: '多根 --root 单/多根、[roots] 持久化与严格加载',
  browser: false,
  async run(t, ctx) {
    const children = [];
    const temp = await realpath(ctx.fixtureTempDir);
    const start = async (args, configDir, options = {}) => {
      const started = await startRun(ctx.binary, args, { configDir, ...options });
      children.push(started.child);
      const ready = await waitFor(
        () => (started.out().includes('  config:') ? true : null),
        { timeout: 10000 },
      );
      if (!ready) throw new Error(`banner did not appear: ${started.log()}`);
      return started;
    };
    const readInstancesJson = (configDir) => {
      const result = runCli(ctx.binary, ['instances', '--json'], {
        MIRADOR_CONFIG_DIR: configDir,
      });
      if (result.status !== 0) {
        throw new Error(`instances --json failed: ${result.stderr}`);
      }
      return JSON.parse(result.stdout);
    };
    const readInstancesTsv = (configDir) => {
      const result = runCli(ctx.binary, ['instances'], {
        MIRADOR_CONFIG_DIR: configDir,
      });
      if (result.status !== 0) {
        throw new Error(`instances failed: ${result.stderr}`);
      }
      return result.stdout;
    };

    const docs = join(temp, 'docs');
    const design = join(temp, 'design');
    await cp(ctx.fixtureRoot, docs, { recursive: true });
    await cp(ctx.fixtureRoot, design, { recursive: true });
    await writeFile(join(design, 'design-only.md'), '# design only\n');
    const elsewhere = join(temp, 'cwd-project');
    await mkdir(elsewhere, { recursive: true });

    try {
      // --- single root: relative bare path keeps `default` and current behavior ---
      const cfgSingleRel = join(temp, 'cfg-single-rel');
      const rel = await start(
        ['run', 'relunit', '--root', './docs', '--host', '127.0.0.1', '--port', String(await freePort())],
        cfgSingleRel,
        { cwd: temp },
      );
      let settings = await readSettings(cfgSingleRel, 'relunit');
      t.eq('relative bare --root is stored under default', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq('single root settings contain [roots]', settings.text.includes('[roots]'), true);
      t.eq('single root settings keep no legacy root field', /^\s*root\s*=/m.test(settings.text), false);
      t.eq('single root settings have no top-level root key', 'root' in settings.fields, false);
      t.eq('single root record carries roots', rel.record.roots, [{ name: 'default', path: docs }]);
      t.eq('single root record has no legacy root field', /^\s*root\s*=/m.test(rel.record.__text), false);
      t.eq('single root record writes [[roots]]', (rel.record.__text.match(/\[\[roots\]\]/g) || []).length, 1);
      t.includes('single root banner keeps root: line', rel.out(), `  root:        ${docs}`);
      t.excludes('single root banner has no roots list', rel.out(), '  roots:');
      const relPage = await fetch(`http://127.0.0.1:${rel.record.main_port}/`);
      const relBody = await relPage.text();
      t.eq('single root / returns the directory page', relPage.status, 200);
      t.includes('single root / lists hello.md', relBody, 'hello.md');
      t.includes('single root / lists notes.txt', relBody, 'notes.txt');
      const relDoc = await fetch(`http://127.0.0.1:${rel.record.main_port}/hello.md`);
      t.eq('single root serves the fixture document', relDoc.status, 200);
      t.includes('single root serves the fixture body', await relDoc.text(), 'RUN-11 fixture');
      const relJson = (await readInstancesJson(cfgSingleRel)).find((row) => row.unit === 'relunit');
      t.eq('single root instances root is the path', relJson?.root, docs);
      t.eq('single root instances roots has one default entry', relJson?.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq(
        'single root instances JSON keeps settings fields',
        [relJson?.settings_started, relJson?.settings_origin],
        [false, ''],
      );
      const relTsv = tsvRowFor(await readInstancesTsv(cfgSingleRel), 'relunit');
      t.eq('single root TSV root column is the path', relTsv[1], docs);
      t.eq('single root TSV keeps five cells', relTsv.length, 5);
      await stopChild(rel.child);
      t.eq('stopped single root leaves no live instances', (await readInstancesJson(cfgSingleRel)).length, 0);

      // --- single root: absolute bare path ---
      const cfgSingleAbs = join(temp, 'cfg-single-abs');
      const abs = await start(
        ['run', 'absunit', '--root', docs, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfgSingleAbs,
      );
      settings = await readSettings(cfgSingleAbs, 'absunit');
      t.eq('absolute bare --root is stored under default', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq('absolute bare root settings keep no legacy root field', /^\s*root\s*=/m.test(settings.text), false);
      t.includes('absolute bare root banner keeps root: line', abs.out(), `  root:        ${docs}`);
      t.eq(
        'absolute bare root serves /',
        (await fetch(`http://127.0.0.1:${abs.record.main_port}/`)).status,
        200,
      );
      await stopChild(abs.child);

      // --- no --root at all: current directory as default ---
      const cfgCwd = join(temp, 'cfg-cwd');
      const cwdRun = await start(
        ['run', 'cwdunit', '--host', '127.0.0.1', '--port', String(await freePort())],
        cfgCwd,
        { cwd: elsewhere },
      );
      settings = await readSettings(cfgCwd, 'cwdunit');
      t.eq('no --root uses the current directory as default', settings.roots, [
        { name: 'default', path: elsewhere },
      ]);
      t.eq('cwd default record stores the canonical cwd', cwdRun.record.roots, [
        { name: 'default', path: elsewhere },
      ]);
      t.includes('cwd default banner is the cwd path', cwdRun.out(), `  root:        ${elsewhere}`);
      t.eq(
        'cwd default serves the cwd directory page',
        (await fetch(`http://127.0.0.1:${cwdRun.record.main_port}/`)).status,
        200,
      );
      await stopChild(cwdRun.child);

      // --- single root: named root still single-root mode ---
      const cfgSingleNamed = join(temp, 'cfg-single-named');
      const named = await start(
        ['run', 'namedunit', '--root', '文档:./docs', '--host', '127.0.0.1', '--port', String(await freePort())],
        cfgSingleNamed,
        { cwd: temp },
      );
      settings = await readSettings(cfgSingleNamed, 'namedunit');
      t.eq('single named --root keeps its root name', settings.roots, [
        { name: '文档', path: docs },
      ]);
      t.eq('single named settings keep no legacy root field', /^\s*root\s*=/m.test(settings.text), false);
      const namedPage = await fetch(`http://127.0.0.1:${named.record.main_port}/`);
      const namedBody = await namedPage.text();
      t.eq('single named root / is still the directory page', namedPage.status, 200);
      t.includes('single named root / lists fixture files', namedBody, 'hello.md');
      t.includes('single named root banner keeps root: line', named.out(), `  root:        ${docs}`);
      t.excludes('single named root banner has no roots list', named.out(), '  roots:');
      const namedJson = (await readInstancesJson(cfgSingleNamed)).find((row) => row.unit === 'namedunit');
      t.eq('single named instances root is the path', namedJson?.root, docs);
      t.eq('single named instances roots keeps the root name', namedJson?.roots, [
        { name: '文档', path: docs },
      ]);
      t.eq('single named TSV root column is the path', tsvRowFor(await readInstancesTsv(cfgSingleNamed), 'namedunit')[1], docs);
      await stopChild(named.child);

      // --- name boundary: 24 Chinese characters are accepted ---
      const cfgBoundary = join(temp, 'cfg-boundary');
      const name24 = '根'.repeat(24);
      const boundary = await start(
        ['run', 'name24', '--root', `${name24}:${docs}`, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfgBoundary,
      );
      settings = await readSettings(cfgBoundary, 'name24');
      t.eq('24-character Chinese root name is accepted', settings.roots, [
        { name: name24, path: docs },
      ]);
      t.includes('24-character root name stays single-root mode', boundary.out(), `  root:        ${docs}`);
      await stopChild(boundary.child);

      // --- colon handling in real paths (POSIX only: Windows forbids `:` names) ---
      if (process.platform !== 'win32') {
        const cfgColon = join(temp, 'cfg-colon');
        const colonDir = join(temp, 'foo:bar');
        await cp(ctx.fixtureRoot, colonDir, { recursive: true });
        const colonBare = await start(
          ['run', 'colonbare', '--root', './foo:bar', '--host', '127.0.0.1', '--port', String(await freePort())],
          cfgColon,
          { cwd: temp },
        );
        settings = await readSettings(cfgColon, 'colonbare');
        t.eq('leading ./ keeps a colon path as a bare default root', settings.roots, [
          { name: 'default', path: colonDir },
        ]);
        t.includes('colon path banner is the canonical path', colonBare.out(), `  root:        ${colonDir}`);
        await stopChild(colonBare.child);

        const nestedColon = join(temp, 'dir', 'file:part');
        await cp(ctx.fixtureRoot, nestedColon, { recursive: true });
        const nested = await start(
          ['run', 'nestedcolon', '--root', 'dir/file:part', '--host', '127.0.0.1', '--port', String(await freePort())],
          cfgColon,
          { cwd: temp },
        );
        settings = await readSettings(cfgColon, 'nestedcolon');
        t.eq('a colon after a slash stays part of the path', settings.roots, [
          { name: 'default', path: nestedColon },
        ]);
        await stopChild(nested.child);

        const barDir = join(temp, 'bar');
        await cp(ctx.fixtureRoot, barDir, { recursive: true });
        const namedBare = await start(
          ['run', 'namedbare', '--root', 'foo:bar', '--host', '127.0.0.1', '--port', String(await freePort())],
          cfgColon,
          { cwd: temp },
        );
        settings = await readSettings(cfgColon, 'namedbare');
        t.eq('a relative value with a colon parses as name:path', settings.roots, [
          { name: 'foo', path: barDir },
        ]);
        t.includes('named single root from colon syntax keeps root: banner', namedBare.out(), `  root:        ${barDir}`);
        await stopChild(namedBare.child);

        const absColon = join(temp, 'a:b');
        await cp(ctx.fixtureRoot, absColon, { recursive: true });
        const absColonRun = await start(
          ['run', 'abscolon', '--root', `文档:${absColon}`, '--host', '127.0.0.1', '--port', String(await freePort())],
          cfgColon,
        );
        settings = await readSettings(cfgColon, 'abscolon');
        t.eq('absolute path with a colon survives named syntax', settings.roots, [
          { name: '文档', path: absColon },
        ]);
        await stopChild(absColonRun.child);
      }

      // --- multi root: one --root with several values ---
      const cfgMulti = join(temp, 'cfg-multi');
      const multi = await start(
        [
          'run', 'multiunit', '--root', '文档:./docs', '设计:./design',
          '--host', '127.0.0.1', '--port', String(await freePort()),
        ],
        cfgMulti,
        { cwd: temp },
      );
      settings = await readSettings(cfgMulti, 'multiunit');
      t.eq('multi --root stores [roots] in declaration order', settings.roots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      t.eq(
        'multi settings keep declaration order in the text',
        settings.text.indexOf('文档') > 0 && settings.text.indexOf('文档') < settings.text.indexOf('设计'),
        true,
      );
      t.eq('multi settings keep no legacy root field', /^\s*root\s*=/m.test(settings.text), false);
      t.eq('multi settings have no top-level root key', 'root' in settings.fields, false);
      const multiOut = multi.out();
      t.includes('multi banner reports the root count', multiOut, '  roots:       2 个');
      t.includes('multi banner lists the first root', multiOut, `  文档: ${docs}`);
      t.includes('multi banner lists the second root', multiOut, `  设计: ${design}`);
      t.eq(
        'multi banner keeps declaration order',
        multiOut.indexOf('  文档: ') < multiOut.indexOf('  设计: '),
        true,
      );
      t.excludes('multi banner has no single-root line', multiOut, '  root:');
      t.eq('multi record lists both roots in order', multi.record.roots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      t.eq('multi record root is null for instances', multi.record.root, null);
      t.eq('multi record writes two [[roots]] blocks', (multi.record.__text.match(/\[\[roots\]\]/g) || []).length, 2);
      t.eq('multi record has no legacy root field', /^\s*root\s*=/m.test(multi.record.__text), false);
      t.eq('multi record default_root is the startup cwd', multi.record.default_root, temp);
      t.eq('multi record effective roots keep declaration order', multi.record.effectiveRoots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      t.eq(
        'multi-root / stays reachable before the selection page lands',
        (await fetch(`http://127.0.0.1:${multi.record.main_port}/`)).status,
        200,
      );
      const multiJson = (await readInstancesJson(cfgMulti)).find((row) => row.unit === 'multiunit');
      t.eq('multi instances root is null', multiJson?.root, null);
      t.eq('multi instances roots keep order and names', multiJson?.roots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      t.eq('multi instances config_dir is the unit directory', multiJson?.config_dir, join(cfgMulti, 'instances', 'multiunit'));
      const multiTsvText = await readInstancesTsv(cfgMulti);
      t.eq(
        'instances TSV header stays five columns',
        multiTsvText.split('\n')[0],
        '运行单元\t根目录\t主地址\t设置页地址\t配置目录',
      );
      const multiTsv = tsvRowFor(multiTsvText, 'multiunit');
      t.eq('multi instances TSV root column lists names', multiTsv[1], '2 个根：文档、设计');
      t.eq('multi instances TSV keeps five cells', multiTsv.length, 5);
      await stopChild(multi.child);

      // --- stored [roots] reused without --root, in order ---
      const reuse = await start(['run', 'multiunit'], cfgMulti, { cwd: elsewhere });
      settings = await readSettings(cfgMulti, 'multiunit');
      t.eq('stored [roots] are reused in order without --root', settings.roots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      t.eq('reused multi roots are recorded in order', reuse.record.roots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      t.includes('reused multi banner still reports roots', reuse.out(), '  roots:       2 个');
      await stopChild(reuse.child);

      // --- explicit single --root replaces multi stored roots ---
      const replaced = await start(['run', 'multiunit', '--root', docs], cfgMulti, { cwd: elsewhere });
      settings = await readSettings(cfgMulti, 'multiunit');
      t.eq('explicit single --root replaces stored multi roots', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq('replacement drops the old root name from settings', settings.text.includes('设计'), false);
      t.includes('replacement banner uses the single-root line', replaced.out(), `  root:        ${docs}`);
      t.excludes('replacement banner drops the roots list', replaced.out(), '  roots:');
      t.eq(
        'replacement / serves the single root directory page',
        (await fetch(`http://127.0.0.1:${replaced.record.main_port}/`)).status,
        200,
      );
      const replacedJson = (await readInstancesJson(cfgMulti)).find((row) => row.unit === 'multiunit');
      t.eq('replaced single instances root is the path', replacedJson?.root, docs);
      t.eq('replaced single instances roots has one entry', replacedJson?.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq(
        'replaced single instances TSV root column is the path',
        tsvRowFor(await readInstancesTsv(cfgMulti), 'multiunit')[1],
        docs,
      );
      await stopChild(replaced.child);
      const reuseSingle = await start(['run', 'multiunit'], cfgMulti, { cwd: elsewhere });
      settings = await readSettings(cfgMulti, 'multiunit');
      t.eq('replaced single root is reused without --root', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.includes('reused single banner uses the root line', reuseSingle.out(), `  root:        ${docs}`);
      await stopChild(reuseSingle.child);

      // --- repeated --root: single -> multi replacement and declaration order ---
      const cfgRepeated = join(temp, 'cfg-repeated');
      const initial = await start(
        ['run', 'swapunit', '--root', '文档:./docs', '--host', '127.0.0.1', '--port', String(await freePort())],
        cfgRepeated,
        { cwd: temp },
      );
      settings = await readSettings(cfgRepeated, 'swapunit');
      t.eq('initial single named root is stored under its name', settings.roots, [
        { name: '文档', path: docs },
      ]);
      await stopChild(initial.child);
      const swapped = await start(
        [
          'run', 'swapunit', '--root', '设计:./design', '--root', '文档:./docs',
          '--host', '127.0.0.1', '--port', String(await freePort()),
        ],
        cfgRepeated,
        { cwd: temp },
      );
      settings = await readSettings(cfgRepeated, 'swapunit');
      t.eq('repeated --root replaces single with multi in order', settings.roots, [
        { name: '设计', path: design },
        { name: '文档', path: docs },
      ]);
      t.eq(
        'repeated --root order is persisted in the text',
        settings.text.indexOf('设计') > 0 && settings.text.indexOf('设计') < settings.text.indexOf('文档'),
        true,
      );
      t.includes('repeated --root banner reports the count', swapped.out(), '  roots:       2 个');
      t.eq(
        'repeated --root banner lists 设计 before 文档',
        swapped.out().indexOf(`  设计: ${design}`) < swapped.out().indexOf(`  文档: ${docs}`),
        true,
      );
      const swappedJson = (await readInstancesJson(cfgRepeated)).find((row) => row.unit === 'swapunit');
      t.eq('repeated --root instances root is null', swappedJson?.root, null);
      t.eq('repeated --root JSON roots keep declaration order', swappedJson?.roots, [
        { name: '设计', path: design },
        { name: '文档', path: docs },
      ]);
      t.eq(
        'repeated --root TSV keeps declaration order',
        tsvRowFor(await readInstancesTsv(cfgRepeated), 'swapunit')[1],
        '2 个根：设计、文档',
      );
      await stopChild(swapped.child);
      const swappedReuse = await start(['run', 'swapunit'], cfgRepeated, { cwd: elsewhere });
      settings = await readSettings(cfgRepeated, 'swapunit');
      t.eq('replaced multi roots are reused in order without --root', settings.roots, [
        { name: '设计', path: design },
        { name: '文档', path: docs },
      ]);
      await stopChild(swappedReuse.child);

      // --- --from copies [roots] order and explicit --root overrides it ---
      const cfgFrom = join(temp, 'cfg-from');
      const source = await start(
        [
          'run', 'src', '--root', '设计:./design', '--root', '文档:./docs',
          '--host', '127.0.0.1', '--port', String(await freePort()),
        ],
        cfgFrom,
        { cwd: temp },
      );
      const sourceSettings = await readSettings(cfgFrom, 'src');
      t.eq('--from source stores multi roots in order', sourceSettings.roots, [
        { name: '设计', path: design },
        { name: '文档', path: docs },
      ]);
      await stopChild(source.child);
      const inherited = await start(['run', 'dst', '--from', 'src'], cfgFrom);
      settings = await readSettings(cfgFrom, 'dst');
      t.eq('--from copies the source [roots] order', settings.roots, sourceSettings.roots);
      t.eq('--from copy records copied roots in order', inherited.record.roots, sourceSettings.roots);
      t.includes('--from copy banner reports multi roots', inherited.out(), '  roots:       2 个');
      t.eq(
        '--from copy keeps order in the settings text',
        settings.text.indexOf('设计') > 0 && settings.text.indexOf('设计') < settings.text.indexOf('文档'),
        true,
      );
      await stopChild(inherited.child);
      const overridden = await start(['run', 'dst-single', '--from', 'src', '--root', docs], cfgFrom);
      settings = await readSettings(cfgFrom, 'dst-single');
      t.eq('--from plus explicit single --root replaces copied roots', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.includes('--from override banner uses the single-root line', overridden.out(), `  root:        ${docs}`);
      await stopChild(overridden.child);
      const overriddenMulti = await start(
        ['run', 'dst-multi', '--from', 'src', '--root', '文档:./docs', '设计:./design'],
        cfgFrom,
        { cwd: temp },
      );
      settings = await readSettings(cfgFrom, 'dst-multi');
      t.eq('--from plus explicit multi --root replaces copied roots in new order', settings.roots, [
        { name: '文档', path: docs },
        { name: '设计', path: design },
      ]);
      await stopChild(overriddenMulti.child);
      t.eq('--from leaves the source settings untouched', (await readSettings(cfgFrom, 'src')).roots, sourceSettings.roots);
      t.eq('--from leaves the source text untouched', (await readSettings(cfgFrom, 'src')).text, sourceSettings.text);

      // --- multi-root banner under 0.0.0.0 exposes the configured roots ---
      const cfgWarn = join(temp, 'cfg-warn');
      const warn = await start(
        [
          'run', 'warnmulti', '--root', '文档:./docs', '设计:./design',
          '--host', '0.0.0.0', '--port', String(await freePort()),
        ],
        cfgWarn,
        { cwd: temp },
      );
      const warned = await waitFor(
        () => (warn.err().includes('warning: listening on all interfaces') ? true : null),
        { timeout: 8000 },
      );
      t.eq('0.0.0.0 warning is emitted for multi roots', warned, true);
      t.includes(
        '0.0.0.0 warning uses the configured-roots wording',
        warn.err(),
        'warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access',
      );
      t.excludes('0.0.0.0 warning no longer prints the wildcard address', warn.err(), 'listening on 0.0.0.0');
      t.excludes('0.0.0.0 warning no longer talks about a single root', warn.err(), 'exposes the root to the network');
      t.includes('0.0.0.0 multi banner still reports roots', warn.out(), '  roots:       2 个');
      const warnOrigin = new URL(warn.record.main_origin);
      t.eq(
        '0.0.0.0 multi main_origin uses a local non-loopback IPv4',
        nonLoopbackIPv4s().includes(warnOrigin.hostname),
        true,
        warn.record.main_origin,
      );
      t.excludes('0.0.0.0 multi main_origin does not expose the wildcard', warn.record.main_origin, '0.0.0.0');
      t.includes('0.0.0.0 multi banner reports the resolved IPv4', warn.out(), `listen:      ${warn.record.main_origin}`);
      t.eq(
        '0.0.0.0 listener is reachable via loopback',
        (await fetch(`http://127.0.0.1:${warn.record.main_port}/`)).status,
        200,
      );
      await stopChild(warn.child);

      // `::` shares the configured-roots warning; some hosts lack IPv6, in
      // which case the process exits and there is nothing to assert.
      const cfgIpv6 = join(temp, 'cfg-ipv6');
      const ipv6 = spawnCli(
        ctx.binary,
        ['run', 'ipv6unit', '--root', docs, '--host', '::', '--port', String(await freePort())],
        { configDir: cfgIpv6 },
      );
      children.push(ipv6.child);
      const ipv6State = await waitFor(
        () => {
          if (ipv6.out().includes('  config:')) return 'started';
          if (ipv6.child.exitCode !== null || ipv6.child.signalCode !== null) return 'stopped';
          return null;
        },
        { timeout: 8000 },
      );
      t.eq(':: host settles as started or exited', ipv6State === 'started' || ipv6State === 'stopped', true);
      if (ipv6State === 'started') {
        const ipv6Warned = await waitFor(
          () => (ipv6.err().includes('warning: listening on all interfaces') ? true : null),
          { timeout: 5000 },
        );
        t.eq(':: warning is emitted', ipv6Warned, true);
        t.includes(
          ':: warning uses the configured-roots wording',
          ipv6.err(),
          'warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access',
        );
        t.includes(':: banner reports the bracketed bind address', ipv6.out(), 'listen:      http://[::]:');
        await stopChild(ipv6.child);
      }

      // --- CLI --root errors: exit 1, stderr wording, no settings, no record ---
      const cfgErrors = join(temp, 'cfg-errors');
      const missingRoot = join(temp, 'missing-root');
      const fileRoot = join(temp, 'file-root.md');
      await writeFile(fileRoot, '# not a directory\n');
      const errorCases = [
        ['multi-root bare relative paths', ['--root', './docs', './design'], '--root 多根时每项都需要 name:path 格式：./docs'],
        ['multi-root bare absolute paths', ['--root', docs, design], `--root 多根时每项都需要 name:path 格式：${docs}`],
        ['mixed named and bare paths', ['--root', `文档:${docs}`, design], `--root 多根时每项都需要 name:path 格式：${design}`],
        ['empty name before the colon', ['--root', ':path'], '--root 需要 name:path 格式：:path'],
        ['empty path after the colon', ['--root', 'docs:'], '--root 需要 name:path 格式：docs:'],
        ['empty --root value', ['--root', ''], '无法解析根目录: '],
        ['missing root path', ['--root', `文档:${missingRoot}`], `无法解析根目录: ${missingRoot}`],
        ['file root path', ['--root', `文档:${fileRoot}`], `根目录不是目录: ${fileRoot}`],
        ['25-character root name', ['--root', `${'a'.repeat(25)}:${docs}`], '根名不能超过 24 个字符。'],
        ['emoji root name', ['--root', `📁:${docs}`], '根名只能包含中文、字母、数字、空格与 - _ .。'],
        ['dot root name', ['--root', `.:${docs}`], '根名不能是 . 或 ..。'],
        ['dotdot root name', ['--root', `..:${docs}`], '根名不能是 . 或 ..。'],
        ['trimmed duplicate names', ['--root', `文档:${docs}`, ` 文档 :${design}`], '根名「文档」重复，请换一个名称。'],
      ];
      for (const reserved of ['_assets', '_format', '_nav', '_archive', '_search']) {
        errorCases.push([
          `reserved root name ${reserved}`,
          ['--root', `${reserved}:${docs}`],
          `根名「${reserved}」是保留名称，请换一个名称。`,
        ]);
      }
      for (const [index, [label, args, expected]] of errorCases.entries()) {
        const unit = `err-${index}`;
        const result = runCli(
          ctx.binary,
          ['run', unit, ...args, '--host', '127.0.0.1', '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: cfgErrors },
        );
        t.eq(`${label} exits 1`, result.status, 1);
        t.includes(`${label} stderr`, result.stderr, expected);
        t.eq(
          `${label} writes no settings`,
          existsSync(join(cfgErrors, 'instances', unit, 'settings.toml')),
          false,
        );
      }
      // `a:./docs a:./design` (relative paths, cwd = temp) is the spec's
      // single-letter duplicate-name case; run it from the temp directory.
      const dupA = spawnSync(
        ctx.binary,
        ['run', 'err-dupa', '--root', 'a:./docs', 'a:./design', '--host', '127.0.0.1', '--port', String(await freePort())],
        {
          cwd: temp,
          env: { ...process.env, MIRADOR_CONFIG_DIR: cfgErrors },
          encoding: 'utf8',
          timeout: 20000,
        },
      );
      t.eq('duplicate single-letter root name exits 1', dupA.status, 1);
      t.includes('duplicate single-letter root name stderr', dupA.stderr, '根名「a」重复，请换一个名称。');
      t.eq(
        'duplicate single-letter root name writes no settings',
        existsSync(join(cfgErrors, 'instances', 'err-dupa', 'settings.toml')),
        false,
      );
      t.eq('CLI root errors write no runtime records', (await readRecords(cfgErrors)).length, 0);
      t.eq('CLI root errors leave only the run-unit lock', existsSync(join(cfgErrors, 'instances', 'err-0', 'run.lock')), true);

      // Unreadable roots only fail for a non-root user; Windows ACLs differ.
      if (typeof process.geteuid === 'function' && process.geteuid() !== 0) {
        const locked = join(temp, 'locked-root');
        await mkdir(locked, { recursive: true });
        const lockedCanonical = await realpath(locked);
        await chmod(locked, 0o000);
        try {
          const unit = 'err-locked';
          const result = runCli(
            ctx.binary,
            ['run', unit, '--root', `锁定:${locked}`, '--host', '127.0.0.1', '--port', String(await freePort())],
            { MIRADOR_CONFIG_DIR: cfgErrors },
          );
          t.eq('unreadable root exits 1', result.status, 1);
          t.includes('unreadable root stderr', result.stderr, `根目录无法读取（权限不足）: ${lockedCanonical}`);
          t.eq(
            'unreadable root writes no settings',
            existsSync(join(cfgErrors, 'instances', unit, 'settings.toml')),
            false,
          );
        } finally {
          await chmod(locked, 0o755);
        }
      }

      // --- stored configuration: strict failures leave the file untouched ---
      const cfgStored = join(temp, 'cfg-stored');
      const seedSettings = async (unit, text) => {
        const dir = join(cfgStored, 'instances', unit);
        await mkdir(dir, { recursive: true });
        const path = join(dir, 'settings.toml');
        await writeFile(path, text);
        return path;
      };
      const storedPort = await freePort();
      const runStored = (unit, extra = []) =>
        runCli(
          ctx.binary,
          ['run', unit, ...extra, '--host', '127.0.0.1', '--port', String(storedPort)],
          { MIRADOR_CONFIG_DIR: cfgStored },
        );

      const legacyText = [
        '# 旧格式配置',
        'host = "127.0.0.1"',
        `port = ${storedPort}`,
        `root = ${JSON.stringify(docs)}`,
        'max_preview = "7K"',
        '',
      ].join('\n');
      const legacyPath = await seedSettings('legacy', legacyText);
      const legacy = runStored('legacy');
      t.eq('legacy root config exits 1', legacy.status, 1);
      t.includes(
        'legacy root config asks to convert root into [roots]',
        legacy.stderr,
        '运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：',
      );
      t.includes('legacy root config names its settings path', legacy.stderr, legacyPath);
      t.eq('legacy root config is left untouched', await readFile(legacyPath, 'utf8'), legacyText);
      const legacyExplicit = runStored('legacy', ['--root', docs]);
      t.eq('legacy root config fails even with explicit --root', legacyExplicit.status, 1);
      t.includes('explicit root does not bypass legacy config', legacyExplicit.stderr, '运行单元配置仍是旧格式（root 字段）');
      t.eq('legacy root config writes no runtime record', (await readRecords(cfgStored)).filter((r) => r.profile === 'legacy').length, 0);

      const legacyBothText = `root = ${JSON.stringify(docs)}\n\n[roots]\ndefault = ${JSON.stringify(design)}\n`;
      const legacyBothPath = await seedSettings('legacy-both', legacyBothText);
      const legacyBoth = runStored('legacy-both');
      t.eq('root + [roots] coexistence fails as legacy format', legacyBoth.status, 1);
      t.includes('coexistence error is the legacy root format error', legacyBoth.stderr, '运行单元配置仍是旧格式（root 字段）');
      t.eq('coexistence leaves settings untouched', await readFile(legacyBothPath, 'utf8'), legacyBothText);
      t.eq(
        'coexistence writes no runtime record',
        (await readRecords(cfgStored)).filter((r) => r.profile === 'legacy-both').length,
        0,
      );

      const corruptText = 'not = [valid\n';
      const corruptPath = await seedSettings('corrupt', corruptText);
      const corrupt = runStored('corrupt');
      t.eq('corrupt TOML exits 1', corrupt.status, 1);
      t.includes('corrupt TOML error names the path', corrupt.stderr, `运行单元配置无法解析：${corruptPath}（`);
      t.includes('corrupt TOML asks for a repair', corrupt.stderr, '）。请修复该文件后重试。');
      t.eq('corrupt TOML is left untouched', await readFile(corruptPath, 'utf8'), corruptText);
      t.eq('corrupt TOML writes no backup', existsSync(`${corruptPath}.bak`), false);
      t.eq('corrupt TOML writes no runtime record', (await readRecords(cfgStored)).filter((r) => r.profile === 'corrupt').length, 0);

      for (const [unit, label, text] of [
        ['roots-scalar', 'scalar [roots]', `host = "127.0.0.1"\nport = ${storedPort}\nroots = "/srv/docs"\n`],
        ['roots-array', 'array [roots]', `host = "127.0.0.1"\nport = ${storedPort}\nroots = ["/srv/docs"]\n`],
        ['roots-number', 'numeric [roots] value', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\ndefault = 123\n`],
      ]) {
        const path = await seedSettings(unit, text);
        const result = runStored(unit);
        t.eq(`${label} exits 1`, result.status, 1);
        t.includes(`${label} error text`, result.stderr, '根目录配置无效：[roots] 必须是名称到路径的映射。');
        t.eq(`${label} leaves settings untouched`, await readFile(path, 'utf8'), text);
      }

      const emptyText = `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n`;
      const emptyPath = await seedSettings('empty-roots', emptyText);
      const empty = runStored('empty-roots');
      t.eq('empty [roots] exits 1', empty.status, 1);
      t.includes('empty [roots] reports at least one root', empty.stderr, '至少保留一个根目录。');
      t.eq('empty [roots] leaves settings untouched', await readFile(emptyPath, 'utf8'), emptyText);

      const storedCases = [
        ['stored-missing', 'stale path', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\ndefault = ${JSON.stringify(missingRoot)}\n`, `无法解析根目录: ${missingRoot}`],
        ['stored-file', 'file path', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\ndefault = ${JSON.stringify(fileRoot)}\n`, `根目录不是目录: ${fileRoot}`],
        ['stored-reserved', 'reserved name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n_nav = ${JSON.stringify(docs)}\n`, '根名「_nav」是保留名称，请换一个名称。'],
        ['stored-slash', 'slash name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"a/b" = ${JSON.stringify(docs)}\n`, '根名不能包含 /、\\、: 或控制字符。'],
        ['stored-colon', 'colon name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"a:b" = ${JSON.stringify(docs)}\n`, '根名不能包含 /、\\、: 或控制字符。'],
        ['stored-backslash', 'backslash name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n'a\\b' = ${JSON.stringify(docs)}\n`, '根名不能包含 /、\\、: 或控制字符。'],
        ['stored-control', 'control-character name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"a\\u0007b" = ${JSON.stringify(docs)}\n`, '根名不能包含 /、\\、: 或控制字符。'],
        ['stored-dot', 'dot name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"." = ${JSON.stringify(docs)}\n`, '根名不能是 . 或 ..。'],
        ['stored-dotdot', 'dotdot name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n".." = ${JSON.stringify(docs)}\n`, '根名不能是 . 或 ..。'],
        ['stored-empty-name', 'empty name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"" = ${JSON.stringify(docs)}\n`, '根名不能为空。'],
        ['stored-long-name', 'overlong name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"${'a'.repeat(25)}" = ${JSON.stringify(docs)}\n`, '根名不能超过 24 个字符。'],
        ['stored-emoji-name', 'emoji name', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"📁" = ${JSON.stringify(docs)}\n`, '根名只能包含中文、字母、数字、空格与 - _ .。'],
        ['stored-duplicate', 'trimmed duplicate names', `host = "127.0.0.1"\nport = ${storedPort}\n\n[roots]\n"文档" = ${JSON.stringify(docs)}\n" 文档 " = ${JSON.stringify(design)}\n`, '根名「文档」重复，请换一个名称。'],
      ];
      for (const [unit, label, text, expected] of storedCases) {
        const path = await seedSettings(unit, text);
        const result = runStored(unit);
        t.eq(`stored ${label} exits 1`, result.status, 1);
        t.includes(`stored ${label} error text`, result.stderr, expected);
        t.eq(`stored ${label} leaves settings untouched`, await readFile(path, 'utf8'), text);
      }
      t.eq('stored root failures write no runtime records', (await readRecords(cfgStored)).length, 0);

      // --- a stored port 0 is rejected instead of auto-allocating -----------
      const storedZeroText = `host = "127.0.0.1"\nport = 0\n\n[roots]\ndefault = ${JSON.stringify(docs)}\n`;
      const storedZeroPath = await seedSettings('stored-port-zero', storedZeroText);
      const storedZero = runCli(ctx.binary, ['run', 'stored-port-zero'], {
        MIRADOR_CONFIG_DIR: cfgStored,
      });
      t.eq('stored port 0 exits 1', storedZero.status, 1);
      t.includes('stored port 0 error text', storedZero.stderr, '监听端口必须是 1–65535 的整数');
      t.eq('stored port 0 leaves settings untouched', await readFile(storedZeroPath, 'utf8'), storedZeroText);
      t.eq('stored port 0 writes no runtime record', (await readRecords(cfgStored)).filter((r) => r.profile === 'stored-port-zero').length, 0);

      // --- explicit --root recovers empty/invalid stored root sets ---
      const recoveredEmpty = await start(['run', 'empty-roots', '--root', docs], cfgStored);
      settings = await readSettings(cfgStored, 'empty-roots');
      t.eq('explicit --root replaces an empty stored [roots]', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq('explicit recovery record has the new root', recoveredEmpty.record.roots, [
        { name: 'default', path: docs },
      ]);
      t.includes('explicit recovery banner keeps root: line', recoveredEmpty.out(), `  root:        ${docs}`);
      await stopChild(recoveredEmpty.child);

      const recoveredStale = await start(['run', 'stored-missing', '--root', docs], cfgStored);
      settings = await readSettings(cfgStored, 'stored-missing');
      t.eq('explicit --root recovers a stale stored root', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq('explicit recovery drops the stale stored path', settings.text.includes('missing-root'), false);
      await stopChild(recoveredStale.child);

      const recoveredReserved = await start(['run', 'stored-reserved', '--root', '文档:./docs'], cfgStored, { cwd: temp });
      settings = await readSettings(cfgStored, 'stored-reserved');
      t.eq('explicit --root recovers an invalid stored root name', settings.roots, [
        { name: '文档', path: docs },
      ]);
      await stopChild(recoveredReserved.child);

      // --- non-root fields keep the tolerant warn-and-drop behavior ---
      const tolerantText = [
        'host = "127.0.0.1"',
        'port = "not-a-port"',
        'archive_max_depth = "abc"',
        'safe = true',
        'html_port = 9001',
        'no_search = true',
        'future_field = "keep me"',
        '',
        '[plugins]',
        'format-prettier = false',
        'broken-plugin = "yes"',
        '',
        '[roots]',
        `default = ${JSON.stringify(docs)}`,
        '',
      ].join('\n');
      const tolerantPath = await seedSettings('tolerant', tolerantText);
      const tolerant = await start(['run', 'tolerant', '--port', String(await freePort()), '--host', '127.0.0.1'], cfgStored);
      const warningsReady = await waitFor(
        () => (tolerant.err().includes('ignored invalid field `port`') ? true : null),
        { timeout: 8000 },
      );
      t.eq('tolerant startup emits field warnings', warningsReady, true);
      t.includes(
        'invalid stored field warns but starts',
        tolerant.err(),
        `warning: could not parse settings ${tolerantPath}: ignored invalid field \`port\``,
      );
      t.includes(
        'invalid plugin value warns but starts',
        tolerant.err(),
        `warning: could not parse settings ${tolerantPath}: ignored invalid field \`plugins.broken-plugin\``,
      );
      t.includes(
        'invalid limit field warns but starts',
        tolerant.err(),
        `warning: could not parse settings ${tolerantPath}: ignored invalid field \`archive_max_depth\``,
      );
      t.eq(
        'tolerant rewrite backs up the original bytes first',
        await readFile(`${tolerantPath}.bak`, 'utf8'),
        tolerantText,
      );
      settings = await readSettings(cfgStored, 'tolerant');
      t.eq('tolerant startup keeps the stored root', settings.roots, [
        { name: 'default', path: docs },
      ]);
      t.eq(
        'rewritten settings drop legacy and invalid keys',
        ['safe', 'html_port', 'no_search', 'future_field', 'broken-plugin', 'not-a-port', 'abc'].some((key) => settings.text.includes(key)),
        false,
      );
      t.eq('dropped limit field falls back to the default', settings.text.includes('archive_max_depth = 2'), true);
      t.eq('rewritten settings keep the valid plugin', settings.text.includes('format-prettier = false'), true);
      t.eq(
        'tolerant server still serves content',
        (await fetch(`http://127.0.0.1:${tolerant.record.main_port}/hello.md`)).status,
        200,
      );
      await stopChild(tolerant.child);

    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};
