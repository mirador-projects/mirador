import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  existsSync,
  findFileRecursive,
  firstRoot,
  freePort,
  parseRootBlocks,
  readRecords,
  readSettings,
  realpath,
  runCli,
  spawnCli,
  startRun,
  stopChild,
} from './_runtime-helpers.mjs';

export const feature = {
  id: 'RUN-02',
  title: '运行单元命名、目录与配置持久化',
  browser: false,
  async run(t, ctx) {
    const children = [];
    const start = async (args, configDir, options = {}) => {
      const started = await startRun(ctx.binary, args, { configDir, ...options });
      children.push(started.child);
      return started;
    };
    const root = ctx.fixtureRoot;
    const canonicalRoot = await realpath(root);
    const temp = ctx.fixtureTempDir;
    try {
      // --- run-unit name matrix through the real binary ---
      const cfgInvalid = join(temp, 'cfg-invalid-names');
      const invalidNames = [
        ['', '运行单元名不能为空'],
        ['   ', '运行单元名不能为空'],
        ['bad name', '运行单元名只能包含'],
        ['bad/name', '运行单元名只能包含'],
        ['bad\\name', '运行单元名只能包含'],
        ['../escape', '运行单元名只能包含'],
        ['/tmp/elsewhere', '运行单元名只能包含'],
        ['.', '运行单元名只能包含'],
        ['..', '运行单元名只能包含'],
        ['team.', '运行单元名只能包含'],
        ['团队', '运行单元名只能包含'],
        ['a'.repeat(65), '运行单元名只能包含'],
        ['CON', '不能使用系统保留名：CON'],
        ['con', '不能使用系统保留名：con'],
        ['COM1', '不能使用系统保留名：COM1'],
        ['LPT9', '不能使用系统保留名：LPT9'],
        ['CON.txt', '不能使用系统保留名：CON.txt'],
        ['con.md', '不能使用系统保留名：con.md'],
        ['COM1.log', '不能使用系统保留名：COM1.log'],
      ];
      for (const [name, expected] of invalidNames) {
        const result = runCli(
          ctx.binary,
          ['run', name, '--root', root, '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: cfgInvalid },
        );
        t.eq(`invalid run-unit name ${JSON.stringify(name)} fails`, result.status !== 0, true);
        t.includes(`invalid run-unit name ${JSON.stringify(name)} error text`, result.stderr, expected);
      }
      t.eq(
        'invalid names create no instances directory',
        existsSync(join(cfgInvalid, 'instances')),
        false,
      );
      t.eq(
        'invalid names write no legacy trust config',
        existsSync(join(cfgInvalid, 'trust.toml')),
        false,
      );

      const cfgNames = join(temp, 'cfg-valid-names');
      for (const rawName of [
        'team.a_1',
        'UPPER',
        'COM0',
        'COM10',
        'LPT0',
        'LPT10',
        '.hidden',
        'a..b',
        'a'.repeat(64),
        '  trimmed  ',
      ]) {
        const expectedName = rawName.trim();
        const started = await start(
          ['run', rawName, '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
          cfgNames,
        );
        const settings = await readSettings(cfgNames, expectedName);
        t.includes(`valid name ${JSON.stringify(rawName)} stores its root`, firstRoot(settings), canonicalRoot);
        t.eq(
          `valid name ${JSON.stringify(rawName)} uses instances/<trimmed>`,
          existsSync(join(cfgNames, 'instances', expectedName, 'settings.toml')),
          true,
        );
        t.eq(`valid name ${JSON.stringify(rawName)} records profile`, started.record.profile, expectedName);
        t.eq(`valid name ${JSON.stringify(rawName)} records config_id`, started.record.config_id, expectedName);
        await stopChild(started.child);
      }

      // --- layout and stored-vs-explicit precedence ---
      const cfg = join(temp, 'cfg-persist');
      const port1 = await freePort();
      const first = await start(
        [
          'run', 'unit-first', '--root', root, '--host', '127.0.0.1', '--port', String(port1),
          '--max-preview', '7K', '--export-max-pages', '12', '--format-max-concurrency', '3',
          '--archive-max-depth', '3', '--folder-zip-max-bytes', '5M',
        ],
        cfg,
      );
      let settings = await readSettings(cfg, 'unit-first');
      t.eq('first run stores max_preview 7K', settings.fields.max_preview, '7K');
      t.eq('first run stores export pages 12', settings.fields.export_max_pages, 12);
      t.eq('first run stores format concurrency 3', settings.fields.format_max_concurrency, 3);
      t.eq('first run stores archive depth 3', settings.fields.archive_max_depth, 3);
      t.eq('first run stores folder zip 5M', settings.fields.folder_zip_max_bytes, '5M');
      t.eq('first run stores its root', firstRoot(settings), canonicalRoot);
      t.eq('unit directory contains run.lock', existsSync(join(cfg, 'instances', 'unit-first', 'run.lock')), true);
      t.eq('unit directory contains settings.toml.lock', existsSync(join(cfg, 'instances', 'unit-first', 'settings.toml.lock')), true);
      t.eq(
        'record config_dir is the unit directory',
        first.record.config_dir,
        join(await realpath(cfg), 'instances', 'unit-first'),
      );
      t.eq('record settings_path points at the unit settings', first.record.settings_path, join(await realpath(cfg), 'instances', 'unit-first', 'settings.toml'));
      t.eq('record lock_path is under run/locks', first.record.lock_path, join(await realpath(cfg), 'run', 'locks', `${first.record.code}.lock`));
      t.eq('record config_id is the unit name', first.record.config_id, 'unit-first');
      await stopChild(first.child);

      // Add plugin overrides, an unknown top-level key and legacy trust-era keys,
      // then rerun without options.
      const settingsPath = settings.path;
      let text = await readFile(settingsPath, 'utf8');
      text = `future_field = "keep me"\nsafe = true\nhtml_port = 4444\n${text}\n[plugins]\n"format-prettier" = false\n`;
      await writeFile(settingsPath, text);
      const port2 = await freePort();
      const second = await start(
        ['run', 'unit-first', '--host', '127.0.0.1', '--port', String(port2)],
        cfg,
        { cwd: temp },
      );
      settings = await readSettings(cfg, 'unit-first');
      t.eq('stored root wins over a different cwd', firstRoot(settings), canonicalRoot);
      t.eq('stored max_preview survives rerun', settings.fields.max_preview, '7K');
      t.eq('stored export pages survive rerun', settings.fields.export_max_pages, 12);
      t.eq('stored format concurrency survives rerun', settings.fields.format_max_concurrency, 3);
      t.eq('stored archive depth survives rerun', settings.fields.archive_max_depth, 3);
      t.eq('stored folder zip survives rerun', settings.fields.folder_zip_max_bytes, '5M');
      t.eq('stored host survives rerun', settings.fields.host, '127.0.0.1');
      t.eq('explicit port overrides stored port', settings.fields.port, port2);
      t.eq('unknown top-level field is ignored', settings.text.includes('future_field'), false);
      t.eq('legacy safe key is ignored and dropped', settings.text.includes('safe ='), false);
      t.eq('legacy html_port key is ignored and dropped', settings.text.includes('html_port'), false);
      t.eq('legacy keys do not change the served root', firstRoot(settings), canonicalRoot);
      t.includes('plugin overrides are retained', settings.text, '[plugins]');
      t.includes('plugin override value is retained', settings.text, 'format-prettier = false');
      t.eq('record default_root is the startup cwd', second.record.default_root, await realpath(temp));
      await stopChild(second.child);

      // Rerun with explicit overrides.
      const port3 = await freePort();
      const third = await start(
        [
          'run', 'unit-first', '--root', 'sub', '--host', '127.0.0.1', '--port', String(port3),
          '--max-preview', '9K', '--archive-max-depth', '5',
          '--folder-zip-max-bytes', '6M', '--format-max-concurrency', '4',
        ],
        cfg,
        { cwd: root },
      );
      settings = await readSettings(cfg, 'unit-first');
      t.eq('explicit relative root is canonicalized', firstRoot(settings), await realpath(join(root, 'sub')));
      t.eq('explicit max_preview overrides stored', settings.fields.max_preview, '9K');
      t.eq('explicit archive depth overrides stored', settings.fields.archive_max_depth, 5);
      t.eq('explicit folder zip overrides stored', settings.fields.folder_zip_max_bytes, '6M');
      t.eq('explicit format concurrency overrides stored', settings.fields.format_max_concurrency, 4);
      t.eq('explicit run stores no safe flag', 'safe' in settings.fields, false);
      t.eq(
        'explicit run stores no removed search fields',
        ['search_max_groups', 'no_search'].some((key) => key in settings.fields),
        false,
      );
      t.eq('explicit run stores no html_port', 'html_port' in settings.fields, false);
      t.eq('explicit run keeps host 127.0.0.1', settings.fields.host, '127.0.0.1');
      t.includes('plugins survive explicit overrides', settings.text, 'format-prettier = false');
      t.eq('explicit port is stored', settings.fields.port, port3);
      await stopChild(third.child);

      // --- corrupt / invalid stored settings ---
      // Malformed TOML now fails startup and leaves both the file and runtime
      // records untouched; it must never silently fall back to defaults.
      const validText = await readFile(settingsPath, 'utf8');
      await writeFile(settingsPath, 'not = [valid\n');
      const corrupt = runCli(
        ctx.binary,
        ['run', 'unit-first', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('corrupt settings fail startup', corrupt.status, 1);
      t.includes('corrupt settings report a parse error', corrupt.stderr, '运行单元配置无法解析：');
      t.includes('corrupt settings ask for repair', corrupt.stderr, '请修复该文件后重试');
      t.eq('corrupt settings are not rewritten', await readFile(settingsPath, 'utf8'), 'not = [valid\n');
      t.eq('corrupt settings leave no live record', (await readRecords(cfg)).length, 0);
      await writeFile(settingsPath, validText);

      await writeFile(
        settingsPath,
        (await readFile(settingsPath, 'utf8')).replace('archive_max_bytes = "200M"', 'archive_max_bytes = "0"'),
      );
      const invalidLimit = runCli(
        ctx.binary,
        ['run', 'unit-first', '--root', root, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('stored invalid limit blocks startup', invalidLimit.status, 1);
      t.includes('stored invalid limit error', invalidLimit.stderr, '压缩包最大体积上限必须大于 0');
      t.eq(
        'stored invalid limit leaves no live record',
        (await readRecords(cfg)).length,
        0,
      );

      await writeFile(
        settingsPath,
        (await readFile(settingsPath, 'utf8'))
          .replace('archive_max_bytes = "0"', 'archive_max_bytes = "200M"')
          .replace(/archive_max_depth = \d+/, 'archive_max_depth = 9'),
      );
      const normalized = await start(
        ['run', 'unit-first', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfg,
      );
      settings = await readSettings(cfg, 'unit-first');
      t.eq('out-of-range stored archive depth normalizes to 2', settings.fields.archive_max_depth, 2);
      await stopChild(normalized.child);

      // --- config directory sources ---
      const realCfg = join(temp, 'realcfg');
      await mkdir(realCfg, { recursive: true });
      const linkCfg = join(temp, 'linkcfg');
      await symlink(realCfg, linkCfg);
      const symlinked = await start(
        ['run', 'symunit', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        linkCfg,
      );
      const canonicalCfg = await realpath(realCfg);
      t.includes('symlinked config dir is canonicalized in the banner', symlinked.out(), `config:      ${canonicalCfg}/instances/symunit`);
      t.excludes('banner does not use the symlink spelling', symlinked.out(), linkCfg);
      t.eq('settings live under the real config dir', existsSync(join(realCfg, 'instances', 'symunit', 'settings.toml')), true);
      t.eq('record config_dir uses the canonical dir', symlinked.record.config_dir, join(canonicalCfg, 'instances', 'symunit'));
      await stopChild(symlinked.child);

      // A missing config leaf under a symlinked parent still resolves the
      // parent canonically before creation (banner + record + instances JSON).
      const realParent = join(temp, 'cfg-real-parent');
      await mkdir(realParent, { recursive: true });
      const canonicalParent = await realpath(realParent);
      const aliasParent = join(temp, 'cfg-alias-parent');
      await symlink(realParent, aliasParent);
      const nestedConfig = join(aliasParent, 'nested-config');
      const nestedPort = await freePort();
      const nested = await start(
        ['run', 'nested-unit', '--root', root, '--host', '127.0.0.1', '--port', String(nestedPort)],
        nestedConfig,
      );
      t.includes(
        'missing config leaf under symlinked parent displays the canonical path',
        nested.out(),
        `config:      ${canonicalParent}/nested-config/instances/nested-unit`,
      );
      t.excludes('banner does not use the symlinked parent spelling', nested.out(), aliasParent);
      t.eq(
        'runtime record uses the canonical config dir for a missing leaf',
        nested.record.config_dir,
        join(canonicalParent, 'nested-config', 'instances', 'nested-unit'),
      );
      await stopChild(nested.child);

      // Empty MIRADOR_CONFIG_DIR falls back to the platform config directory.
      const home = join(temp, 'home-fallback');
      await mkdir(home, { recursive: true });
      const fallbackPort = await freePort();
      const fallback = spawnCli(
        ctx.binary,
        ['run', 'homeunit', '--root', root, '--host', '127.0.0.1', '--port', String(fallbackPort)],
        {
          env: {
            MIRADOR_CONFIG_DIR: '',
            HOME: home,
            XDG_CONFIG_HOME: join(home, '.config'),
          },
        },
      );
      children.push(fallback.child);
      const fallbackSettings = await findFileRecursive(home, join('instances', 'homeunit', 'settings.toml'));
      t.eq('empty MIRADOR_CONFIG_DIR uses the platform config dir', Boolean(fallbackSettings), true);
      t.includes('platform config dir is under the temporary HOME', fallbackSettings || '', home);
      t.includes('platform config dir is named mirador', fallbackSettings || '', 'mirador');
      if (fallbackSettings) {
        const parsedRoots = parseRootBlocks(await readFile(fallbackSettings, 'utf8'));
        t.eq('fallback config stores the root under default', parsedRoots[0]?.name, 'default');
        t.eq('fallback config stores the root', parsedRoots[0]?.path, canonicalRoot);
      }
      await stopChild(fallback.child);

      // --- root resolution ---
      const cwdUnit = await start(
        ['run', 'cwdunit', '--host', '127.0.0.1', '--port', String(await freePort())],
        join(temp, 'cfg-cwd'),
        { cwd: join(root, 'sub') },
      );
      const subCanonical = await realpath(join(root, 'sub'));
      settings = await readSettings(join(temp, 'cfg-cwd'), 'cwdunit');
      t.eq('default root is the canonical cwd', firstRoot(settings), subCanonical);
      t.eq('record default_root is the canonical cwd', cwdUnit.record.default_root, subCanonical);
      await stopChild(cwdUnit.child);

      const rootLink = join(temp, 'root-link');
      await symlink(root, rootLink);
      const linkRooted = await start(
        ['run', 'linkroot', '--root', rootLink, '--host', '127.0.0.1', '--port', String(await freePort())],
        join(temp, 'cfg-link-root'),
      );
      settings = await readSettings(join(temp, 'cfg-link-root'), 'linkroot');
      t.eq('symlinked root resolves to its canonical target', firstRoot(settings), canonicalRoot);
      t.eq('record root matches the canonical root', linkRooted.record.root, canonicalRoot);
      await stopChild(linkRooted.child);

      for (const [unitName, rootArg, expectedText, label] of [
        ['badroot', join(temp, 'missing-root'), '无法解析根目录', 'missing root'],
        ['rootfile', join(root, 'hello.md'), '根目录不是目录', 'root is a file'],
      ]) {
        const badCfg = join(temp, `cfg-${unitName}`);
        const badRoot = runCli(
          ctx.binary,
          ['run', unitName, '--root', rootArg, '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: badCfg },
        );
        t.eq(`${label} fails`, badRoot.status, 1);
        t.includes(`${label} error text`, badRoot.stderr, expectedText);
        t.eq(`${label} leaves run.lock residue`, existsSync(join(badCfg, 'instances', unitName, 'run.lock')), true);
        t.eq(`${label} writes no settings`, existsSync(join(badCfg, 'instances', unitName, 'settings.toml')), false);
        t.eq(`${label} writes no trust config`, existsSync(join(badCfg, 'trust.toml')), false);
        t.eq(`${label} writes no runtime record`, (await readRecords(badCfg)).length, 0);
      }
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};
