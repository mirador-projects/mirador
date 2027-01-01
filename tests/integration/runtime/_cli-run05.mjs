import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { restartRequestPath } from '../../support/runtime-contract.mjs';
import {
  existsSync,
  freePort,
  holdFlock,
  readRecord,
  readRecords,
  readSettings,
  realpath,
  releaseFlock,
  runCli,
  startRun,
  stopChild,
  waitFor,
} from './_runtime-helpers.mjs';

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function validRuntimeCode(code) {
  return typeof code === 'string'
    && code.length === 8
    && [...code].every((ch) => CODE_ALPHABET.includes(ch))
    && ![...code].some((ch) => 'ilo01'.includes(ch));
}

export const feature = {
  id: 'RUN-05',
  title: '运行锁、单实例与陈旧运行时清理',
  browser: false,
  async run(t, ctx) {
    const children = [];
    const start = async (args, configDir, options = {}) => {
      const started = await startRun(ctx.binary, args, { configDir, ...options });
      children.push(started.child);
      return started;
    };
    const root = ctx.fixtureRoot;
    const temp = ctx.fixtureTempDir;
    try {
      // --- two different units, distinct valid codes, instances listing ---
      const cfg = join(temp, 'cfg-locks');
      const alpha = await start(
        ['run', 'alpha', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfg,
      );
      const beta = await start(
        ['run', 'beta', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfg,
      );
      const canonicalCfg = await realpath(cfg);
      t.eq('alpha runtime code uses the short alphabet', validRuntimeCode(alpha.record.code), true, alpha.record.code);
      t.eq('beta runtime code uses the short alphabet', validRuntimeCode(beta.record.code), true, beta.record.code);
      t.eq('two live units get distinct runtime codes', alpha.record.code !== beta.record.code, true);
      t.eq('alpha record file is named after its code', existsSync(join(canonicalCfg, 'run', `${alpha.record.code}.toml`)), true);
      t.eq('beta record file is named after its code', existsSync(join(canonicalCfg, 'run', `${beta.record.code}.toml`)), true);
      t.eq('alpha holds its instance lock', existsSync(join(canonicalCfg, 'run', 'locks', `${alpha.record.code}.lock`)), true);
      t.eq('beta holds its instance lock', existsSync(join(canonicalCfg, 'run', 'locks', `${beta.record.code}.lock`)), true);
      t.eq('alpha has a run-unit lock file', existsSync(join(canonicalCfg, 'instances', 'alpha', 'run.lock')), true);
      t.eq('beta has a run-unit lock file', existsSync(join(canonicalCfg, 'instances', 'beta', 'run.lock')), true);

      const instancesJson = runCli(ctx.binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: cfg });
      t.eq('instances --json exits 0 with two live units', instancesJson.status, 0);
      const records = JSON.parse(instancesJson.stdout);
      t.eq('instances lists both live units', records.map((record) => record.unit).sort(), ['alpha', 'beta']);
      const instancesTsv = runCli(ctx.binary, ['instances'], { MIRADOR_CONFIG_DIR: cfg });
      t.eq('instances TSV has a header plus two rows', instancesTsv.stdout.trimEnd().split('\n').length, 3);
      t.includes('instances TSV keeps five columns', instancesTsv.stdout.split('\n')[0], '运行单元\t根目录\t主地址\t设置页地址\t配置目录');

      // Same name while live coexists with the two-unit listing.
      const same = runCli(
        ctx.binary,
        ['run', 'alpha', '--max-preview', '9K', '--root', root, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfg },
      );
      t.eq('same-name start against a live unit exits 0', same.status, 0);
      t.includes('same-name start reports the live origin', same.stdout, '运行单元 alpha 已在运行：主地址 http://127.0.0.1:');
      t.eq('same-name start leaves the alpha record untouched', (await readRecord(cfg, alpha.record.code)).pid, alpha.child.pid);
      t.eq('same-name start does not rewrite alpha settings', (await readSettings(cfg, 'alpha')).fields.max_preview, '20M');

      await stopChild(alpha.child);
      await stopChild(beta.child);
      const allStopped = await waitFor(async () => (await readRecords(cfg)).length === 0, { timeout: 6000 });
      t.eq('stopping both units clears their runtime records', allStopped, true);
      t.eq('stopping removes alpha instance lock', existsSync(join(canonicalCfg, 'run', 'locks', `${alpha.record.code}.lock`)), false);
      t.eq('stopping removes beta instance lock', existsSync(join(canonicalCfg, 'run', 'locks', `${beta.record.code}.lock`)), false);

      // --- stale cleanup while one live unit stays running ---
      const live = await start(
        ['run', 'live', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfg,
      );
      const liveCode = live.record.code;
      await writeFile(join(canonicalCfg, 'run', `${liveCode}.link.toml`), 'legacy-live-link');
      await writeFile(join(canonicalCfg, 'run', `${liveCode}.link.lock`), 'legacy-live-lock');

      const deadLock = join(canonicalCfg, 'run', 'locks', 'dead2345.lock');
      await writeFile(deadLock, '');
      await writeFile(
        join(canonicalCfg, 'run', 'dead2345.toml'),
        [
          'code = "dead2345"',
          'profile = "dead"',
          'pid = 999999',
          'started_unix = 1',
          'version = "test"',
          `roots = [{ name = "default", path = ${JSON.stringify(root)} }]`,
          `lock_path = ${JSON.stringify(deadLock)}`,
          'main_origin = "http://127.0.0.1:1"',
          'main_port = 1',
          'settings_origin = ""',
          '',
        ].join('\n'),
      );
      await writeFile(join(canonicalCfg, 'run', 'corrupt.toml'), 'not = [valid');
      const legacyRecordPath = join(canonicalCfg, 'run', 'oldroot1.toml');
      await writeFile(
        legacyRecordPath,
        [
          'code = "oldroot1"',
          'profile = "oldroot"',
          'pid = 999998',
          'started_unix = 1',
          'version = "test"',
          `root = ${JSON.stringify(root)}`,
          `lock_path = ${JSON.stringify(join(canonicalCfg, 'run', 'locks', 'oldroot1.lock'))}`,
          'main_origin = "http://127.0.0.1:1"',
          'main_port = 1',
          'settings_origin = ""',
          '',
        ].join('\n'),
      );
      await writeFile(join(canonicalCfg, 'run', 'locks', 'oldroot1.lock'), '');
      await writeFile(join(canonicalCfg, 'run', 'leftover.toml.tmp'), 'partial');
      await writeFile(join(canonicalCfg, 'run', 'orphan.link.toml'), 'orphan');
      await writeFile(join(canonicalCfg, 'run', 'orphan.link.lock'), 'orphan');
      await writeFile(join(canonicalCfg, 'run', 'orphan.lock'), 'orphan');
      await writeFile(join(canonicalCfg, 'run', 'orphan-note.txt'), 'keep');
      await writeFile(restartRequestPath(canonicalCfg, 'dead2345'), 'profile = "dead"\n');

      const cleaned = runCli(ctx.binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: cfg });
      t.eq('instances after cleanup exits 0', cleaned.status, 0);
      t.eq('instances only lists the live unit', JSON.parse(cleaned.stdout).map((record) => record.unit), ['live']);
      t.eq('dead runtime record is removed', existsSync(join(canonicalCfg, 'run', 'dead2345.toml')), false);
      t.eq('dead runtime lock is removed', existsSync(deadLock), false);
      t.eq('corrupt runtime TOML is removed', existsSync(join(canonicalCfg, 'run', 'corrupt.toml')), false);
      t.eq('legacy single-root runtime record is removed', existsSync(legacyRecordPath), false);
      t.eq('run temp file is removed', existsSync(join(canonicalCfg, 'run', 'leftover.toml.tmp')), false);
      t.eq('orphan legacy link is removed', existsSync(join(canonicalCfg, 'run', 'orphan.link.toml')), false);
      t.eq('orphan link sibling lock is removed', existsSync(join(canonicalCfg, 'run', 'orphan.link.lock')), false);
      t.eq('orphan plain lock is kept', existsSync(join(canonicalCfg, 'run', 'orphan.lock')), true);
      t.eq('unrelated run file is kept', existsSync(join(canonicalCfg, 'run', 'orphan-note.txt')), true);
      t.eq('dead-code restart request is removed even though its TOML is valid', existsSync(restartRequestPath(canonicalCfg, 'dead2345')), false);
      t.eq('live runtime record is kept', existsSync(join(canonicalCfg, 'run', `${liveCode}.toml`)), true);
      t.eq('live legacy link is kept', existsSync(join(canonicalCfg, 'run', `${liveCode}.link.toml`)), true);
      t.eq('live legacy link lock is kept', existsSync(join(canonicalCfg, 'run', `${liveCode}.link.lock`)), true);
      t.eq('live instance lock is kept', existsSync(join(canonicalCfg, 'run', 'locks', `${liveCode}.lock`)), true);
      t.eq('live unit still serves HTTP', (await fetch(`http://127.0.0.1:${live.record.main_port}/`)).status, 200);
      await stopChild(live.child);
      await waitFor(async () => (await readRecords(cfg)).length === 0, { timeout: 6000 });

      // --- SIGKILL crash leaves stale runtime files; next run cleans them ---
      const crashPort = await freePort();
      const crash = await start(
        ['run', 'crash', '--root', root, '--host', '127.0.0.1', '--port', String(crashPort)],
        cfg,
      );
      const oldCrashCode = crash.record.code;
      crash.child.kill('SIGKILL');
      await waitFor(async () => crash.child.exitCode !== null || crash.child.signalCode !== null, { timeout: 5000 });
      await waitFor(async () => !(await fetch(`http://127.0.0.1:${crashPort}/`).then(() => true).catch(() => false)), { timeout: 5000 });
      t.eq('SIGKILL leaves the runtime record file behind', existsSync(join(canonicalCfg, 'run', `${oldCrashCode}.toml`)), true);
      t.eq('SIGKILL leaves the instance lock file behind', existsSync(join(canonicalCfg, 'run', 'locks', `${oldCrashCode}.lock`)), true);
      t.eq('SIGKILL leaves run.lock unlocked', existsSync(join(canonicalCfg, 'instances', 'crash', 'run.lock')), true);

      const rerun = await start(
        ['run', 'crash', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort())],
        cfg,
      );
      t.eq('rerun after crash starts with a new code', rerun.record.code !== oldCrashCode, true);
      t.eq('rerun after crash cleans the stale record', existsSync(join(canonicalCfg, 'run', `${oldCrashCode}.toml`)), false);
      t.eq('rerun after crash cleans the stale lock', existsSync(join(canonicalCfg, 'run', 'locks', `${oldCrashCode}.lock`)), false);
      t.eq('rerun after crash serves HTTP', (await fetch(`http://127.0.0.1:${rerun.record.main_port}/`)).status, 200);
      await stopChild(rerun.child);
      await waitFor(async () => (await readRecords(cfg)).length === 0, { timeout: 6000 });

      // --- run.lock held externally without a live record ---
      const lockedDir = join(canonicalCfg, 'instances', 'locked');
      await mkdir(lockedDir, { recursive: true });
      const runLock = join(lockedDir, 'run.lock');
      await writeFile(runLock, '');
      const holder = await holdFlock(runLock);
      try {
        const blocked = runCli(
          ctx.binary,
          ['run', 'locked', '--root', root, '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: cfg },
        );
        t.eq('externally held run.lock fails the start', blocked.status, 1);
        t.includes('externally held run.lock error text', blocked.stderr, '运行单元 locked 已在运行');
        t.eq('externally held run.lock writes no settings', existsSync(join(lockedDir, 'settings.toml')), false);
      } finally {
        await releaseFlock(holder);
      }
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};
