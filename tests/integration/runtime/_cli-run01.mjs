import { join } from 'node:path';
import {
  closeServer,
  existsSync,
  freePort,
  occupyPort,
  firstRoot,
  readSettings,
  realpath,
  runCli,
  startRun,
  stopChild,
} from './_runtime-helpers.mjs';

export const feature = {
  id: 'RUN-01',
  title: 'CLI 命令拓扑、默认值与参数校验',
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
      // --- topology: no subcommand, unknown commands, help/version ---
      const cfgAbsent = join(temp, 'cfg-absent');
      let result = runCli(ctx.binary, [], { MIRADOR_CONFIG_DIR: cfgAbsent });
      t.eq('no subcommand exits 1', result.status, 1);
      t.includes('no subcommand names run', result.stderr, '请使用 mirador run <名字> 启动运行单元');
      t.eq('no subcommand creates no config directory', existsSync(cfgAbsent), false);

      result = runCli(ctx.binary, ['bogus'], { MIRADOR_CONFIG_DIR: cfgAbsent });
      t.eq('unknown subcommand exits 2', result.status, 2);
      t.includes('unknown subcommand is reported', result.stderr, "unrecognized subcommand 'bogus'");

      result = runCli(ctx.binary, ['--help'], { MIRADOR_CONFIG_DIR: cfgAbsent });
      t.eq('root --help exits 0', result.status, 0);
      for (const publicCommand of ['run', 'settings-link', 'instances']) {
        t.includes(`root help lists ${publicCommand}`, result.stdout, publicCommand);
      }
      t.excludes('root help hides internal settings server', result.stdout, '__settings-serve');
      t.excludes('root help has no global --from', result.stdout, '--from');
      t.eq('help creates no config directory', existsSync(cfgAbsent), false);

      result = runCli(ctx.binary, ['--version'], { MIRADOR_CONFIG_DIR: cfgAbsent });
      t.eq('--version exits 0', result.status, 0);
      t.eq('--version prints mirador version', /^mirador \d+\.\d+\.\d+/.test(result.stdout), true);

      result = runCli(ctx.binary, ['run', '--help'], { MIRADOR_CONFIG_DIR: cfgAbsent });
      t.eq('run --help exits 0', result.status, 0);
      for (const needle of [
        '--from',
        '--host',
        '--port',
        '--root',
        '--max-preview',
        '--export-max-bytes',
        '--export-max-pages',
        '--export-max-depth',
        '--archive-max-depth',
        '--archive-max-bytes',
        '--archive-max-extracted-bytes',
        '--archive-max-entries',
        '--archive-max-entry-bytes',
        '--archive-cache-bytes',
        '--folder-zip-max-bytes',
        '--format-max-output-bytes',
        '--format-max-concurrency',
        '--max-connections',
        '--connection-read-timeout',
        '--archive-extract-concurrency',
        '--search-concurrency',
        '--package-concurrency',
        '--task-queue-limit',
        '--task-wait-timeout',
        '--tls-cert',
        '--tls-key',
        '--verbose',
        '[default: 127.0.0.1]',
        '[default: 8000]',
        '[default: 20M]',
        '[default: 50M]',
        '[default: 200]',
        '[default: 16]',
        '[default: 200M]',
        '[default: 1G]',
        '[default: 20000]',
        '[default: 100M]',
        '[default: 4G]',
        '[default: 256M]',
        '[default: 32M]',
        '无认证，所有根目录可读',
        '单根可用路径（保存为根名 default）或 name:path',
        '多根每项用 name:path',
        '相对路径含冒号时写成 ./foo:bar',
        '必须与 --tls-key 同时提供',
        '监听端口（1–65535）',
      ]) {
        t.includes(`run help documents ${needle}`, result.stdout, needle);
      }
      for (const flag of [
        '--max-connections', '--connection-read-timeout', '--archive-extract-concurrency',
        '--search-concurrency', '--package-concurrency', '--task-queue-limit', '--task-wait-timeout',
      ]) {
        t.eq(`run help shows a numeric default for ${flag}`, new RegExp(`${flag}[\\s\\S]*?\\[default: \\d+\\]`).test(result.stdout), true);
      }
      for (const removed of [
        '--html-port',
        '--safe',
        '--trust',
        '--untrusted',
        '--security-level',
        '--no-search',
        '--search-scan-files',
        '--search-scan-time-ms',
        '--search-max-groups',
        '--search-max-hits',
        '--search-hits-per-file',
      ]) {
        t.excludes(`run help omits removed ${removed}`, result.stdout, removed);
      }

      const instancesHelp = runCli(ctx.binary, ['instances', '--help']);
      t.includes('instances help lists --json', instancesHelp.stdout, '--json');
      t.excludes('instances help has no service options', instancesHelp.stdout, '--port');
      const linkHelp = runCli(ctx.binary, ['settings-link', '--help']);
      t.includes('settings-link help lists --global', linkHelp.stdout, '--global');
      t.excludes('settings-link help has no service options', linkHelp.stdout, '--port');

      // --- subcommand option isolation ---
      const cfgOptions = join(temp, 'cfg-options');
      for (const [args, label] of [
        [['instances', '--port', '9000'], 'instances --port'],
        [['instances', '--root', '/tmp'], 'instances --root'],
        [['instances', '--from', 'base'], 'instances --from'],
        [['instances', '--archive-max-entries', '5'], 'instances --archive-max-entries'],
        [['settings-link', 'unit', '--port', '9000'], 'settings-link --port'],
        [['settings-link', 'unit', '--root', '/tmp'], 'settings-link --root'],
        [['settings-link', 'unit', '--from', 'base'], 'settings-link --from'],
        [['settings-link', '--global', '--json'], 'settings-link --global --json'],
        [['--port', '9000', 'run', 'unit'], 'top-level --port'],
        [['run', 'unit', '--json'], 'run --json'],
        [['run', 'unit', '--bogus'], 'run --bogus'],
        [['run', 'unit', '--no-search'], 'run --no-search'],
        [['run', 'unit', '--search-max-groups', '5'], 'run --search-max-groups'],
        [['run', 'unit', '--search-scan-files', '10'], 'run --search-scan-files'],
      ]) {
        const isolated = runCli(ctx.binary, args, { MIRADOR_CONFIG_DIR: cfgOptions });
        t.eq(`${label} is rejected`, isolated.status, 2);
        t.includes(`${label} reports an argument error`, isolated.stderr, 'error:');
      }
      t.eq('rejected subcommand options create no config directory', existsSync(cfgOptions), false);

      result = runCli(ctx.binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: join(temp, 'cfg-empty') });
      t.eq('instances --json on empty config exits 0', result.status, 0);
      t.eq('instances --json on empty config prints []', result.stdout, '[]\n');

      for (const [args, expected] of [
        [['settings-link'], '请提供运行单元名，或使用 --global'],
        [['settings-link', 'unit', '--global'], 'settings-link --global 不接受运行单元名'],
        [['settings-link', '--global', 'unit'], 'settings-link --global 不接受运行单元名'],
      ]) {
        const cfg = join(temp, `cfg-${args.length}-${expected.length}`);
        const linkError = runCli(ctx.binary, args, { MIRADOR_CONFIG_DIR: cfg });
        t.eq(`settings-link argument rule fails for ${args.join(' ')}`, linkError.status, 1);
        t.includes(`settings-link argument rule explains ${args.join(' ')}`, linkError.stderr, expected);
        t.eq(`settings-link argument rule creates no link for ${args.join(' ')}`, existsSync(cfg), false);
      }

      // --- defaults persisted by a minimal run ---
      const cfgDefaults = join(temp, 'cfg-defaults');
      const port1 = await freePort();
      const defaults = await start(
        ['run', 'defaults', '--root', root, '--port', String(port1)],
        cfgDefaults,
      );
      let settings = await readSettings(cfgDefaults, 'defaults');
      t.eq('default run stores host 127.0.0.1', settings.fields.host, '127.0.0.1');
      t.eq('default run stores the requested port', settings.fields.port, port1);
      t.eq('default run stores canonical root', firstRoot(settings), canonicalRoot);
      t.eq('default run stores no html_port', 'html_port' in settings.fields, false);
      t.eq('default run stores no safe flag', 'safe' in settings.fields, false);
      t.eq('default run stores max_preview 20M', settings.fields.max_preview, '20M');
      t.eq('default run stores export max bytes 50M', settings.fields.export_max_bytes, '50M');
      t.eq('default run stores export max pages 200', settings.fields.export_max_pages, 200);
      t.eq('default run stores export max depth 16', settings.fields.export_max_depth, 16);
      t.eq('default run stores archive max bytes 200M', settings.fields.archive_max_bytes, '200M');
      t.eq('default run stores archive max extracted 1G', settings.fields.archive_max_extracted_bytes, '1G');
      t.eq('default run stores archive max entries 20000', settings.fields.archive_max_entries, 20000);
      t.eq('default run stores archive max entry 100M', settings.fields.archive_max_entry_bytes, '100M');
      t.eq('default run stores archive cache 4G', settings.fields.archive_cache_bytes, '4G');
      t.eq('default run stores folder zip 256M', settings.fields.folder_zip_max_bytes, '256M');
      t.eq('default run stores formatter output 32M', settings.fields.format_max_output_bytes, '32M');
      t.eq('default run stores formatter concurrency 2', settings.fields.format_max_concurrency, 2);
      for (const key of ['max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency', 'search_concurrency', 'package_concurrency', 'task_queue_limit', 'task_wait_timeout_secs']) {
        t.eq(`default run stores ${key} as an integer`, Number.isInteger(settings.fields[key]), true, `${key}=${settings.fields[key]}`);
      }
      for (const key of ['max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency', 'search_concurrency', 'package_concurrency']) {
        t.eq(`default ${key} is positive`, settings.fields[key] >= 1, true, `${key}=${settings.fields[key]}`);
      }
      t.eq('default run stores archive depth 2', settings.fields.archive_max_depth, 2);
      t.eq(
        'default run stores no removed search fields',
        [
          'search_scan_files',
          'search_scan_time_ms',
          'search_max_groups',
          'search_max_hits',
          'search_hits_per_file',
          'no_search',
        ].some((key) => key in settings.fields),
        false,
      );
      t.eq('default run stores verbose=false', settings.fields.verbose, false);
      t.eq('default run stores no TLS paths', settings.text.includes('tls_cert'), false);
      t.eq('default run record uses the actual port', defaults.record.main_port, port1);
      t.eq(
        'default run record omits removed trust fields',
        ['html_port', 'trusted', 'security_level'].some((key) => key in defaults.record),
        false,
      );
      t.includes('default banner shows listen origin', defaults.out(), `listen:      http://127.0.0.1:${port1}`);
      t.includes('default banner shows 20 MB max preview', defaults.out(), 'max preview: 20 MB');
      await stopChild(defaults.child);

      // --- custom sizes and all 8 limits persist ---
      const cfgCustom = join(temp, 'cfg-custom');
      const port2 = await freePort();
      const custom = await start(
        [
          'run', 'custom', '--root', root, '--host', '127.0.0.1', '--port', String(port2),
          '--max-preview', '2K', '--export-max-bytes', '1M', '--export-max-pages', '3', '--export-max-depth', '4',
          '--archive-max-bytes', '1M', '--archive-max-extracted-bytes', '2M', '--archive-max-entries', '5',
          '--archive-max-entry-bytes', '1M', '--archive-cache-bytes', '3M',
          '--folder-zip-max-bytes', '1M', '--format-max-output-bytes', '1M', '--format-max-concurrency', '4',
          '--max-connections', '17', '--connection-read-timeout', '9',
          '--archive-extract-concurrency', '5', '--search-concurrency', '6',
          '--package-concurrency', '2', '--task-queue-limit', '0', '--task-wait-timeout', '0',
          '--archive-max-depth', '4',
        ],
        cfgCustom,
      );
      settings = await readSettings(cfgCustom, 'custom');
      t.eq('custom run stores 2K preview', settings.fields.max_preview, '2K');
      t.eq('custom run stores 1M export', settings.fields.export_max_bytes, '1M');
      t.eq('custom run stores export pages 3', settings.fields.export_max_pages, 3);
      t.eq('custom run stores export depth 4', settings.fields.export_max_depth, 4);
      t.eq('custom run stores archive max bytes 1M', settings.fields.archive_max_bytes, '1M');
      t.eq('custom run stores archive max extracted 2M', settings.fields.archive_max_extracted_bytes, '2M');
      t.eq('custom run stores archive entries 5', settings.fields.archive_max_entries, 5);
      t.eq('custom run stores archive entry 1M', settings.fields.archive_max_entry_bytes, '1M');
      t.eq('custom run stores archive cache 3M', settings.fields.archive_cache_bytes, '3M');
      t.eq('custom run stores folder zip 1M', settings.fields.folder_zip_max_bytes, '1M');
      t.eq('custom run stores format output 1M', settings.fields.format_max_output_bytes, '1M');
      t.eq('custom run stores format concurrency 4', settings.fields.format_max_concurrency, 4);
      t.eq('custom run stores max connections 17', settings.fields.max_connections, 17);
      t.eq('custom run stores connection read timeout 9', settings.fields.connection_read_timeout_secs, 9);
      t.eq('custom run stores archive extract concurrency 5', settings.fields.archive_extract_concurrency, 5);
      t.eq('custom run stores search concurrency 6', settings.fields.search_concurrency, 6);
      t.eq('custom run stores package concurrency 2', settings.fields.package_concurrency, 2);
      t.eq('custom run accepts task queue limit 0', settings.fields.task_queue_limit, 0);
      t.eq('custom run accepts task wait timeout 0', settings.fields.task_wait_timeout_secs, 0);
      t.eq('custom run stores archive depth 4', settings.fields.archive_max_depth, 4);
      t.eq(
        'custom run stores no removed search fields',
        ['search_max_groups', 'search_hits_per_file', 'no_search'].some((key) => key in settings.fields),
        false,
      );
      t.eq('custom run stores no safe flag', 'safe' in settings.fields, false);
      t.eq('custom run stores no html_port', 'html_port' in settings.fields, false);
      t.eq(
        'custom run record omits removed trust fields',
        ['html_port', 'trusted', 'security_level'].some((key) => key in custom.record),
        false,
      );
      t.includes('custom banner shows 2 KB preview', custom.out(), 'max preview: 2 KB');
      const customPage = await fetch(`http://127.0.0.1:${port2}/hello.md`);
      t.eq('custom run serves the fixture root', customPage.status, 200);
      const customNotes = await fetch(`http://127.0.0.1:${port2}/notes.txt`);
      t.eq('custom run serves fixture notes.txt', customNotes.status, 200);
      t.includes('custom run returns fixture notes.txt content', await customNotes.text(), 'plain text note');
      await stopChild(custom.child);

      // The 16-concurrency hard upper bound is accepted at the boundary.
      const cfgBoundary = join(temp, 'cfg-concurrency-boundary');
      const boundaryPort = await freePort();
      const boundary = await start(
        [
          'run', 'boundary', '--root', root, '--host', '127.0.0.1', '--port', String(boundaryPort),
          '--format-max-concurrency', '16',
        ],
        cfgBoundary,
      );
      const boundarySettings = await readSettings(cfgBoundary, 'boundary');
      t.eq('format concurrency 16 is accepted at the boundary', boundarySettings.fields.format_max_concurrency, 16);
      t.eq('format concurrency 16 run serves the fixture document', (await fetch(`http://127.0.0.1:${boundaryPort}/hello.md`)).status, 200);
      await stopChild(boundary.child);

      // 0 values for preview/export are accepted and persisted.
      const cfgZero = join(temp, 'cfg-zero-size');
      const occupied = await occupyPort(await freePort());
      const occupiedPort = occupied.address().port;
      result = runCli(
        ctx.binary,
        [
          'run', 'zeros', '--root', root, '--port', String(occupiedPort),
          '--max-preview', '0', '--export-max-bytes', '0', '--export-max-pages', '0', '--export-max-depth', '0',
        ],
        { MIRADOR_CONFIG_DIR: cfgZero },
      );
      await closeServer(occupied);
      t.eq('zero preview/export values reach port binding', result.status, 1);
      t.includes('zero-value run fails at port binding after saving settings', result.stderr, `端口 ${occupiedPort} 已被占用`);
      settings = await readSettings(cfgZero, 'zeros');
      t.eq('zero preview is stored as 0', settings.fields.max_preview, '0');
      t.eq('zero export bytes is stored as 0', settings.fields.export_max_bytes, '0');
      t.eq('zero export pages is stored as 0', settings.fields.export_max_pages, 0);
      t.eq('zero export depth is stored as 0', settings.fields.export_max_depth, 0);

      // --- invalid sizes, limits and numeric arguments ---
      const cfgBad = join(temp, 'cfg-bad');
      for (const [args, expected] of [
        [['--max-preview', 'abc'], '无效的 --max-preview'],
        [['--max-preview', '1.5M'], '无效的 --max-preview'],
        [['--max-preview', '18446744073709551615K'], '--max-preview 溢出'],
        [['--export-max-bytes', 'bad'], '无效的 --export-max-bytes'],
        [['--export-max-bytes', '18446744073709551615K'], '--export-max-bytes 溢出'],
      ]) {
        const unitName = `bad-${args[1].length}-${Math.random().toString(36).slice(2, 8)}`;
        const bad = runCli(
          ctx.binary,
          ['run', unitName, '--root', root, '--port', String(await freePort()), ...args],
          { MIRADOR_CONFIG_DIR: cfgBad },
        );
        t.eq(`invalid size ${args.join(' ')} fails`, bad.status !== 0, true);
        t.includes(`invalid size ${args.join(' ')} explains itself`, bad.stderr, expected);
        t.eq(
          `invalid size ${args.join(' ')} writes no settings`,
          existsSync(join(cfgBad, 'instances', unitName, 'settings.toml')),
          false,
        );
      }

      const zeroLimits = [
        ['--archive-max-bytes', '压缩包最大体积上限必须大于 0'],
        ['--archive-max-extracted-bytes', '压缩包解压后总量上限必须大于 0'],
        ['--archive-max-entries', '压缩包最多条目数必须大于 0'],
        ['--archive-max-entry-bytes', '压缩包单条目大小上限必须大于 0'],
        ['--archive-cache-bytes', '压缩包解压缓存上限必须大于 0'],
        ['--folder-zip-max-bytes', '文件夹打包临时 zip 上限必须大于 0'],
        ['--format-max-output-bytes', '格式化输出上限必须大于 0'],
        ['--format-max-concurrency', '格式化并发数必须大于 0'],
        ['--max-connections', '最大连接数必须是 1–4294967295 的整数'],
        ['--connection-read-timeout', '连接读超时必须是 1–4294967295 的整数（秒）'],
        ['--archive-extract-concurrency', '压缩包解压并发必须是 1–4294967295 的整数'],
        ['--search-concurrency', '搜索并发必须是 1–4294967295 的整数'],
        ['--package-concurrency', '打包与离线导出并发必须是 1–4294967295 的整数'],
      ];
      t.eq('all 8 resource limits plus 5 connection/task caps are exercised', zeroLimits.length, 13);
      for (const [flag, expected] of zeroLimits) {
        const unitName = `zero-${flag.slice(2)}`;
        const bad = runCli(
          ctx.binary,
          ['run', unitName, '--root', root, '--port', String(await freePort()), flag, '0'],
          { MIRADOR_CONFIG_DIR: cfgBad },
        );
        t.eq(`${flag} 0 is rejected`, bad.status !== 0, true);
        t.includes(`${flag} 0 error text`, bad.stderr, expected);
        t.eq(
          `${flag} 0 writes no settings`,
          existsSync(join(cfgBad, 'instances', unitName, 'settings.toml')),
          false,
        );
      }
      for (const [flag, value, expected] of [
        ['--format-max-concurrency', '17', '格式化并发数不能超过 16'],
      ]) {
        const upper = runCli(
          ctx.binary,
          ['run', `upper-${flag.slice(2)}`, '--root', root, '--port', String(await freePort()), flag, value],
          { MIRADOR_CONFIG_DIR: cfgBad },
        );
        t.eq(`${flag} upper bound is rejected`, upper.status !== 0, true);
        t.includes(`${flag} upper bound error text`, upper.stderr, expected);
      }
      const malformedEntry = runCli(
        ctx.binary,
        ['run', 'malformed-entry', '--root', root, '--port', String(await freePort()), '--archive-max-entries', 'abc'],
        { MIRADOR_CONFIG_DIR: cfgBad },
      );
      t.eq('non-numeric archive entries is rejected', malformedEntry.status, 2);
      t.includes('non-numeric archive entries names the flag', malformedEntry.stderr, '--archive-max-entries');

      // clap range checks and unknown-option errors happen before any config write.
      for (const args of [
        ['run', 'range', '--root', root, '--archive-max-depth', '0'],
        ['run', 'range', '--root', root, '--archive-max-depth', '6'],
        ['run', 'range', '--root', root, '--max-connections', '4294967296'],
        ['run', 'range', '--root', root, '--task-wait-timeout=-1'],
        ['run', 'range', '--root', root, '--port', '65536'],
        ['run', 'range', '--root', root, '--export-max-pages=-1'],
        ['run', 'range', '--root', root, '--trust'],
        ['run', 'range', '--root', root, '--safe'],
        ['run', 'range', '--root', root, '--html-port', '9001'],
        ['run', 'range', '--root', root, '--security-level', '4'],
        ['run', 'range', '--root', root, '--no-search'],
        ['run', 'range', '--root', root, '--search-scan-files', '10'],
        ['run', 'range', '--root', root, '--search-max-groups', '5'],
      ]) {
        const cfg = join(temp, `cfg-clap-${args.at(-1)}`);
        const ranged = runCli(ctx.binary, args, { MIRADOR_CONFIG_DIR: cfg });
        t.eq(`clap rejects ${args.slice(-2).join(' ')}`, ranged.status, 2);
        t.eq(`clap rejection creates no config for ${args.slice(-2).join(' ')}`, existsSync(cfg), false);
      }

      // TLS needs both files; the app-level check runs before settings are written.
      const cfgTls = join(temp, 'cfg-tls-pair');
      const tlsOnly = runCli(
        ctx.binary,
        ['run', 'tls-one', '--root', root, '--port', String(await freePort()), '--tls-cert', '/tmp/cert.pem'],
        { MIRADOR_CONFIG_DIR: cfgTls },
      );
      t.eq('single TLS flag fails', tlsOnly.status, 1);
      t.includes('single TLS flag names --tls-cert', tlsOnly.stderr, '--tls-cert');
      t.includes('single TLS flag names --tls-key', tlsOnly.stderr, '--tls-key');
      t.eq(
        'single TLS flag leaves no settings',
        existsSync(join(cfgTls, 'instances', 'tls-one', 'settings.toml')),
        false,
      );
      t.eq('single TLS flag leaves no trust config', existsSync(join(cfgTls, 'trust.toml')), false);
      t.eq('single TLS flag leaves the run.lock residue', existsSync(join(cfgTls, 'instances', 'tls-one', 'run.lock')), true);
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};
