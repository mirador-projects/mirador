import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import {
  closeServer,
  existsSync,
  freePort,
  holdFlock,
  occupyPort,
  readInstanceRows,
  readRecord,
  readRecords,
  firstRoot,
  readSettings,
  realpath,
  releaseFlock,
  runCli,
  spawnCli,
  startRun,
  statusOnly,
  stopChild,
  waitFor,
} from './_runtime-helpers.mjs';

export const feature = {
  id: 'RUN-03',
  title: 'run 启动、同名运行中与停止后重跑',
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
      // --- first start, layout and runtime record fields ---
      const cfg = join(temp, 'cfg-main');
      const port1 = await freePort();
      const first = await start(
        ['run', 'unit-a', '--root', root, '--host', '127.0.0.1', '--port', String(port1), '--max-preview', '7K'],
        cfg,
      );
      t.eq('first run writes a runtime record', first.record.code.length > 0, true);
      t.eq('record profile is the unit name', first.record.profile, 'unit-a');
      t.eq('record config_id is the unit name', first.record.config_id, 'unit-a');
      t.eq('record pid is the child pid', first.record.pid, first.child.pid);
      t.eq('record root is canonical', first.record.root, canonicalRoot);
      t.eq('record main_origin is http loopback', first.record.main_origin, `http://127.0.0.1:${port1}`);
      t.eq('record main_port matches the listener', first.record.main_port, port1);
      const firstRows = await readInstanceRows(cfg);
      t.eq('first run exposes one instance row', firstRows.length, 1);
      t.eq(
        'instance row omits removed trust fields',
        ['html_port', 'trusted', 'security_level'].some((key) => key in firstRows[0]),
        false,
      );
      t.eq('record settings_origin starts empty', first.record.settings_origin, '');
      t.eq('record exposes its settings path', first.record.settings_path, join(await realpath(cfg), 'instances', 'unit-a', 'settings.toml'));
      t.eq('record lock path is in run/locks', first.record.lock_path, join(await realpath(cfg), 'run', 'locks', `${first.record.code}.lock`));
      t.eq('record started_unix is numeric', Number.isFinite(first.record.started_unix) && first.record.started_unix > 0, true);
      t.includes('banner names the unit', first.out(), 'unit:        unit-a');
      t.includes('banner names canonical config dir', first.out(), `config:      ${await realpath(cfg)}/instances/unit-a`);
      for (const removed of ['html:', 'safe:', 'trust:', 'security:']) {
        t.excludes(`banner omits removed ${removed}`, first.out(), removed);
      }
      let settings = await readSettings(cfg, 'unit-a');
      t.eq('first run persists max_preview', settings.fields.max_preview, '7K');
      t.eq('first run serves HTTP', (await fetch(`http://127.0.0.1:${port1}/`)).status, 200);
      const initialCode = first.record.code;

      // --- same name while running: exit 0, explain, no writeback ---
      let same = runCli(
        ctx.binary,
        ['run', 'unit-a', '--max-preview', '8K', '--port', String(await freePort()), '--root', root],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('same-name run while live exits 0', same.status, 0);
      t.includes('same-name run reports the main origin', same.stdout, `运行单元 unit-a 已在运行：主地址 http://127.0.0.1:${port1}`);
      settings = await readSettings(cfg, 'unit-a');
      t.eq('same-name run leaves stored max_preview untouched', settings.fields.max_preview, '7K');
      t.eq('same-name run leaves one live record', (await readRecords(cfg)).length, 1);
      t.eq('same-name run leaves the original process alive', first.child.exitCode, null);

      // Same-name rerun validates its own options before reporting the
      // running address: an invalid invocation fails without writing settings.
      const sameInvalid = runCli(
        ctx.binary,
        [
          'run', 'unit-a', '--max-preview', 'abc', '--archive-max-bytes', '0',
          '--root', root, '--port', String(await freePort()),
        ],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('same-name run rejects invalid options while live', sameInvalid.status, 1);
      t.includes(
        'same-name run with invalid options explains the invalid size',
        sameInvalid.stderr,
        '--max-preview',
      );
      t.excludes(
        'same-name run with invalid options does not report the running address',
        sameInvalid.stdout,
        '运行单元 unit-a 已在运行',
      );
      settings = await readSettings(cfg, 'unit-a');
      t.eq('same-name run with invalid options leaves stored settings untouched', settings.fields.max_preview, '7K');
      t.eq('same-name run with invalid options leaves one live record', (await readRecords(cfg)).length, 1);

      // A valid same-name rerun still reports the running address (exit 0).
      const sameValid = runCli(
        ctx.binary,
        ['run', 'unit-a', '--max-preview', '8K', '--port', String(await freePort()), '--root', root],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('same-name run with valid options still exits 0', sameValid.status, 0);
      t.includes(
        'same-name run with valid options still reports the running unit',
        sameValid.stdout,
        '运行单元 unit-a 已在运行：主地址',
      );

      const duplicateFrom = runCli(
        ctx.binary,
        ['run', 'unit-a', '--from', 'unit-a', '--root', root, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('--from to an existing running unit fails', duplicateFrom.status !== 0, true);
      t.includes(
        '--from existing unit explains the conflict',
        duplicateFrom.stderr,
        '运行单元已存在：unit-a，不能从其他运行单元创建新的同名运行单元',
      );
      settings = await readSettings(cfg, 'unit-a');
      t.eq('--from conflict leaves the target settings untouched', settings.fields.max_preview, '7K');

      // Stop and wait for cleanup, then hold run.lock without a live record.
      await stopChild(first.child);
      const stopped = await waitFor(async () => (await readRecords(cfg)).length === 0, { timeout: 5000 });
      t.eq('stopping removes the runtime record', stopped, true);
      t.eq('stopping removes the instance lock file', existsSync(join(cfg, 'run', 'locks', `${initialCode}.lock`)), false);
      t.eq('stopping keeps run.lock as an unlocked file', existsSync(join(cfg, 'instances', 'unit-a', 'run.lock')), true);
      t.eq('stopping closes the main listener', await waitFor(async () => (await statusOnly(`http://127.0.0.1:${port1}/`)).startsWith('ERR'), { timeout: 5000 }) !== null, true);

      const lockPath = join(cfg, 'instances', 'unit-a', 'run.lock');
      const holder = await holdFlock(lockPath);
      try {
        const blocked = runCli(
          ctx.binary,
          ['run', 'unit-a', '--max-preview', '9K', '--root', root, '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: cfg },
        );
        t.eq('held run.lock without a live record fails', blocked.status, 1);
        t.includes('held run.lock error text', blocked.stderr, '运行单元 unit-a 已在运行');
        settings = await readSettings(cfg, 'unit-a');
        t.eq('held run.lock leaves stored settings unchanged', settings.fields.max_preview, '7K');
      } finally {
        await releaseFlock(holder);
      }

      // A legacy single-root record has no `roots` and cannot be treated as a
      // live record by the same-name or cleanup paths.
      const legacyRecordPath = join(cfg, 'run', 'legacy01.toml');
      await writeFile(
        legacyRecordPath,
        [
          'code = "legacy01"',
          'profile = "unit-a"',
          'pid = 999999',
          'started_unix = 1',
          'version = "test"',
          `root = ${JSON.stringify(canonicalRoot)}`,
          `lock_path = ${JSON.stringify(join(cfg, 'run', 'locks', 'legacy01.lock'))}`,
          'main_origin = "http://127.0.0.1:1"',
          'main_port = 1',
          'settings_origin = ""',
          '',
        ].join('\n'),
      );
      await writeFile(join(cfg, 'run', 'locks', 'legacy01.lock'), '');
      t.eq('legacy single-root record is present before the rerun', existsSync(legacyRecordPath), true);

      // --- rerun after stop writes back new options and rotates the code ---
      const port3 = await freePort();
      const again = await start(
        ['run', 'unit-a', '--root', root, '--host', '127.0.0.1', '--port', String(port3), '--max-preview', '9K'],
        cfg,
      );
      t.eq('rerun after stop obtains a new runtime code', again.record.code !== initialCode, true);
      t.eq('old runtime record is gone', (await readRecord(cfg, initialCode)) === null, true);
      t.eq('rerun cleans the legacy single-root record', existsSync(legacyRecordPath), false);
      t.eq('legacy single-root record is not readable after cleanup', await readRecord(cfg, 'legacy01'), null);
      t.eq('rerun row exposes the new roots', again.record.roots, [
        { name: 'default', path: canonicalRoot },
      ]);
      t.eq('rerun row root is the canonical path', again.record.root, canonicalRoot);
      settings = await readSettings(cfg, 'unit-a');
      t.eq('rerun writes back new max_preview', settings.fields.max_preview, '9K');
      t.eq('rerun writes back new port', settings.fields.port, port3);
      t.eq('rerun serves on the new port', (await fetch(`http://127.0.0.1:${port3}/`)).status, 200);
      await stopChild(again.child);
      await waitFor(async () => (await readRecords(cfg)).length === 0, { timeout: 5000 });

      // --- simultaneous same-name start race ---
      const raceCfg = join(temp, 'cfg-race');
      const racePortA = await freePort();
      const racePortB = await freePort();
      const procA = spawnCli(
        ctx.binary,
        ['run', 'race-unit', '--root', root, '--host', '127.0.0.1', '--port', String(racePortA), '--max-preview', '7K'],
        { configDir: raceCfg },
      );
      const procB = spawnCli(
        ctx.binary,
        ['run', 'race-unit', '--root', root, '--host', '127.0.0.1', '--port', String(racePortB), '--max-preview', '8K'],
        { configDir: raceCfg },
      );
      children.push(procA.child, procB.child);
      const raceRecord = await waitFor(async () => {
        const records = await readRecords(raceCfg);
        return records.find((record) => record.profile === 'race-unit') || null;
      }, { timeout: 10000 });
      t.eq('race leaves exactly one live record', Boolean(raceRecord), true);
      const winner = raceRecord && raceRecord.pid === procA.child.pid ? procA : procB;
      const loser = winner === procA ? procB : procA;
      const winnerPort = winner === procA ? racePortA : racePortB;
      const winnerPreview = winner === procA ? '7K' : '8K';
      const loserExit = (await waitFor(async () => {
        if (loser.child.exitCode !== null) return { code: loser.child.exitCode };
        return null;
      }, { timeout: 6000 }))?.code ?? null;
      t.eq('race loser exits with 0 or 1', loserExit === 0 || loserExit === 1, true, `exit=${loserExit} ${loser.log()}`);
      if (loserExit === 0) {
        t.includes('race loser exiting 0 reports the running unit', loser.out(), '运行单元 race-unit 已在运行');
      } else {
        t.includes('race loser exiting 1 reports the run-unit lock', loser.err(), '运行单元 race-unit 已在运行');
      }
      t.eq('race keeps a single live record for the unit', (await readRecords(raceCfg)).filter((record) => record.profile === 'race-unit').length, 1);
      const raceSettings = await readSettings(raceCfg, 'race-unit');
      t.eq('race settings belong to the winner', raceSettings.fields.max_preview, winnerPreview);
      t.eq('race winner serves HTTP', (await fetch(`http://127.0.0.1:${winnerPort}/`)).status, 200);
      await stopChild(procA.child);
      await stopChild(procB.child);
      await waitFor(async () => (await readRecords(raceCfg)).length === 0, { timeout: 5000 });

      // --- failed startups: side effects and write ordering ---
      const badCases = [
        ['badroot', ['--root', join(temp, 'missing-root')], '无法解析根目录'],
        ['badlimit', ['--root', root, '--archive-max-bytes', '0'], '压缩包最大体积上限必须大于 0'],
        ['badtls', ['--root', root, '--tls-cert', join(temp, 'missing-cert.pem')], 'TLS 启动信息不完整'],
      ];
      for (const [unitName, extraArgs, expected] of badCases) {
        const badCfg = join(temp, `cfg-${unitName}`);
        const failed = runCli(
          ctx.binary,
          ['run', unitName, ...extraArgs, '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: badCfg },
        );
        t.eq(`${unitName} startup fails`, failed.status !== 0, true);
        t.includes(`${unitName} error text`, failed.stderr, expected);
        t.eq(`${unitName} leaves run.lock residue`, existsSync(join(badCfg, 'instances', unitName, 'run.lock')), true);
        t.eq(`${unitName} writes no settings`, existsSync(join(badCfg, 'instances', unitName, 'settings.toml')), false);
        t.eq(`${unitName} writes no trust config`, existsSync(join(badCfg, 'trust.toml')), false);
        t.eq(`${unitName} writes no runtime record`, (await readRecords(badCfg)).length, 0);
      }

      // Port binding happens before settings are persisted: a port conflict
      // leaves no settings.toml (only the run-unit lock) and releases the port.
      const conflictCfg = join(temp, 'cfg-conflict');
      const occupied = await occupyPort(await freePort());
      const occupiedPort = occupied.address().port;
      const conflict = runCli(
        ctx.binary,
        ['run', 'conflict-unit', '--root', root, '--host', '127.0.0.1', '--port', String(occupiedPort), '--max-preview', '6K'],
        { MIRADOR_CONFIG_DIR: conflictCfg },
      );
      await closeServer(occupied);
      t.eq('port conflict fails startup', conflict.status, 1);
      t.includes('port conflict error text', conflict.stderr, `端口 ${occupiedPort} 已被占用，请用 --port 换一个端口`);
      t.eq('port conflict leaves run.lock residue', existsSync(join(conflictCfg, 'instances', 'conflict-unit', 'run.lock')), true);
      t.eq('port conflict writes no settings', existsSync(join(conflictCfg, 'instances', 'conflict-unit', 'settings.toml')), false);
      t.eq('port conflict writes no trust config', existsSync(join(conflictCfg, 'trust.toml')), false);
      t.eq('port conflict writes no runtime record', (await readRecords(conflictCfg)).length, 0);

      const portAfterConflict = await freePort();
      const recovered = await start(
        ['run', 'conflict-unit', '--host', '127.0.0.1', '--port', String(portAfterConflict)],
        conflictCfg,
      );
      settings = await readSettings(conflictCfg, 'conflict-unit');
      t.eq('rerun after port conflict starts from defaults (no failed options persisted)', settings.fields.max_preview, '20M');
      t.eq('rerun after port conflict starts on a free port', recovered.record.main_port, portAfterConflict);
      t.eq('rerun after port conflict serves HTTP', (await fetch(`http://127.0.0.1:${portAfterConflict}/`)).status, 200);
      await stopChild(recovered.child);
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};
