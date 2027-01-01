import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createSelfSignedCert } from '../../support/harness.mjs';
import {
  canBindPort,
  closeServer,
  existsSync,
  freeMainWithNext,
  freePort,
  httpsRequest,
  nonLoopbackIPv4s,
  occupyPort,
  readRecords,
  firstRoot,
  readSettings,
  realpath,
  runCli,
  startRun,
  stopChild,
  waitFor,
} from './_runtime-helpers.mjs';

const NAV_HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

async function occupyNextToFreeMain() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const main = await freePort();
    if (main >= 65534) continue;
    try {
      const next = await occupyPort(main + 1);
      return { main, next };
    } catch { /* next port raced; try again */ }
  }
  throw new Error('could not reserve a main port with an occupied next port');
}

export const feature = {
  id: 'RUN-06',
  title: '监听绑定、端口规则与启动校验顺序',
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
      // --- a fixed custom port binds and serves HTML on that origin ---
      const customPort = await freePort();
      const cfgCustom = join(temp, 'cfg-custom-port');
      const custom = await start(
        ['run', 'custom', '--root', root, '--host', '127.0.0.1', '--port', String(customPort)],
        cfgCustom,
      );
      const mainCustom = Number(custom.record.main_port);
      t.eq('custom port records the requested main port', mainCustom, customPort);
      t.eq('record main_origin uses the requested port', custom.record.main_origin, `http://127.0.0.1:${mainCustom}`);
      t.includes('banner reports the requested main listener', custom.out(), `listen:      http://127.0.0.1:${mainCustom}`);
      for (const removed of ['html:', 'safe:', 'trust:', 'security:']) {
        t.excludes(`banner omits removed ${removed}`, custom.out(), removed);
      }
      t.eq(
        'record omits removed trust fields',
        ['html_port', 'trusted', 'security_level'].some((key) => key in custom.record),
        false,
      );
      let settings = await readSettings(cfgCustom, 'custom');
      t.eq('settings keep the requested fixed port', settings.fields.port, customPort);
      t.eq('settings persist no html_port', 'html_port' in settings.fields, false);
      t.eq('main origin serves the root', (await fetch(`http://127.0.0.1:${mainCustom}/hello.md`)).status, 200);
      const html = await fetch(`http://127.0.0.1:${mainCustom}/page.html`, {
        redirect: 'manual',
        headers: NAV_HEADERS,
      });
      t.eq('HTML is served directly on the main origin', html.status, 200);
      t.includes('HTML response is the raw document', await html.text(), 'RUN-06 HTML');
      await stopChild(custom.child);

      // --- port 0 is rejected for run units (setting processes still use 0) ---
      const cfgZero = join(temp, 'cfg-zero');
      const zeroReject = runCli(
        ctx.binary,
        ['run', 'zero', '--root', root, '--host', '127.0.0.1', '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfgZero },
      );
      t.eq('--port 0 is rejected', zeroReject.status, 2);
      t.includes('--port 0 error explains the valid range', zeroReject.stderr, '监听端口必须是 1–65535 的整数');
      t.eq('--port 0 writes no settings', existsSync(join(cfgZero, 'instances', 'zero', 'settings.toml')), false);
      t.eq('--port 0 writes no runtime record', (await readRecords(cfgZero)).length, 0);

      // --- occupied main port: error, no settings persisted, no record ---
      const cfgConflict = join(temp, 'cfg-conflict');
      const occupied = await occupyPort(await freePort());
      const occupiedPort = occupied.address().port;
      const conflict = runCli(
        ctx.binary,
        ['run', 'conflict', '--root', root, '--host', '127.0.0.1', '--port', String(occupiedPort), '--max-preview', '6K'],
        { MIRADOR_CONFIG_DIR: cfgConflict },
      );
      await closeServer(occupied);
      t.eq('occupied main port fails startup', conflict.status, 1);
      t.includes('occupied main port error text', conflict.stderr, `端口 ${occupiedPort} 已被占用，请用 --port 换一个端口`);
      t.eq('occupied main port leaves run.lock residue', existsSync(join(cfgConflict, 'instances', 'conflict', 'run.lock')), true);
      t.eq('occupied main port writes no settings', existsSync(join(cfgConflict, 'instances', 'conflict', 'settings.toml')), false);
      t.eq('occupied main port writes no trust config', existsSync(join(cfgConflict, 'trust.toml')), false);
      t.eq('occupied main port writes no runtime record', (await readRecords(cfgConflict)).length, 0);
      const freeAfterConflict = await freePort();
      const recovered = await start(
        ['run', 'conflict', '--root', root, '--host', '127.0.0.1', '--port', String(freeAfterConflict)],
        cfgConflict,
      );
      t.eq('failed port start releases its run-unit lock', recovered.record.main_port, freeAfterConflict);
      t.eq('failed port start does not persist the failed options', (await readSettings(cfgConflict, 'conflict')).fields.max_preview, '20M');
      await stopChild(recovered.child);

      // --- a busy main+1 port no longer affects startup ---
      const reserved = await occupyNextToFreeMain();
      const cfgNextBusy = join(temp, 'cfg-next-busy');
      const nextBusy = await start(
        ['run', 'nextbusy', '--root', root, '--host', '127.0.0.1', '--port', String(reserved.main)],
        cfgNextBusy,
      );
      t.eq('unit starts while main+1 is occupied', nextBusy.record.main_port, reserved.main);
      t.eq('busy main+1 leaves no html_port field', 'html_port' in nextBusy.record, false);
      const nextBusyHtml = await fetch(`http://127.0.0.1:${reserved.main}/page.html`, {
        headers: NAV_HEADERS,
        redirect: 'manual',
      });
      t.eq('HTML on the main origin is not redirected', nextBusyHtml.status, 200);
      t.includes('HTML on the main origin stays raw', await nextBusyHtml.text(), 'RUN-06 HTML');
      await stopChild(nextBusy.child);
      await closeServer(reserved.next);
      t.eq(
        'stopping the unit releases the main listener',
        (await waitFor(() => canBindPort(reserved.main), { timeout: 5000 })) !== null,
        true,
      );

      // --- TLS scheme for the single main origin ---
      const cfgTls = join(temp, 'cfg-tls');
      const certDir = join(temp, 'tls-certs');
      await mkdir(certDir, { recursive: true });
      const cert = createSelfSignedCert(certDir);
      const tlsMain = await freeMainWithNext();
      const tls = await start(
        [
          'run', 'tls-unit', '--root', root, '--host', '127.0.0.1', '--port', String(tlsMain),
          '--tls-cert', cert.cert, '--tls-key', cert.key,
        ],
        cfgTls,
      );
      const actualTlsMain = Number(tls.record.main_port);
      t.eq('TLS main_origin uses https', tls.record.main_origin, `https://127.0.0.1:${actualTlsMain}`);
      t.includes('TLS banner listen uses https', tls.out(), `listen:      https://127.0.0.1:${actualTlsMain}`);
      t.excludes('TLS banner omits the html line', tls.out(), 'html:');
      t.eq('TLS main origin serves HTTPS', (await httpsRequest(`https://127.0.0.1:${actualTlsMain}/hello.md`)).status, 200);
      const tlsHtml = await httpsRequest(`https://127.0.0.1:${actualTlsMain}/page.html`, { headers: NAV_HEADERS });
      t.eq('TLS HTML is served directly on the main origin', tlsHtml.status, 200);
      t.includes('TLS HTML response is raw', tlsHtml.body, 'RUN-06 HTML');
      await stopChild(tls.child);
      await waitFor(async () => (await readRecords(cfgTls)).length === 0, { timeout: 5000 });

      // Explicit empty TLS values clear the stored certificate/key so the unit
      // can be restarted over HTTP without editing settings.toml by hand.
      const clearPort = await freePort();
      const cleared = await start(
        [
          'run', 'tls-unit', '--root', root, '--host', '127.0.0.1', '--port', String(clearPort),
          '--tls-cert', '', '--tls-key', '',
        ],
        cfgTls,
      );
      const clearedSettings = await readSettings(cfgTls, 'tls-unit');
      t.eq('CLI empty TLS values clear tls_cert', 'tls_cert' in clearedSettings.fields, false);
      t.eq('CLI empty TLS values clear tls_key', 'tls_key' in clearedSettings.fields, false);
      t.eq('cleared TLS unit serves plain HTTP', cleared.record.main_origin, `http://127.0.0.1:${clearPort}`);
      t.eq('cleared TLS unit responds over HTTP', (await fetch(`http://127.0.0.1:${clearPort}/`)).status, 200);
      await stopChild(cleared.child);
      await waitFor(async () => (await readRecords(cfgTls)).length === 0, { timeout: 5000 });

      // --- 0.0.0.0 warning ---
      const cfgWarn = join(temp, 'cfg-warn');
      const warnPort = await freePort();
      const localIPv4s = nonLoopbackIPv4s();
      t.eq('test host has a non-loopback IPv4 for the 0.0.0.0 scenario', localIPv4s.length > 0, true, JSON.stringify(localIPv4s));
      const warn = await start(
        ['run', 'warn', '--root', root, '--host', '0.0.0.0', '--port', String(warnPort)],
        cfgWarn,
      );
      const warned = await waitFor(
        () => (warn.err().includes('warning: listening on all interfaces') ? true : null),
        { timeout: 8000 },
      );
      t.eq('0.0.0.0 warning is emitted', warned, true, warn.err());
      t.includes(
        '0.0.0.0 prints the network exposure warning',
        warn.err(),
        'warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access',
      );
      t.excludes('0.0.0.0 warning no longer prints the wildcard address', warn.err(), 'listening on 0.0.0.0');
      const warnUrl = new URL(warn.record.main_origin);
      t.eq(
        '0.0.0.0 main_origin uses a local non-loopback IPv4',
        [localIPv4s.includes(warnUrl.hostname), warnUrl.port],
        [true, String(warnPort)],
        warn.record.main_origin,
      );
      t.excludes('0.0.0.0 main_origin does not expose the wildcard', warn.record.main_origin, '0.0.0.0');
      t.includes('0.0.0.0 banner reports the resolved IPv4 origin', warn.out(), `listen:      ${warn.record.main_origin}`);
      t.excludes('0.0.0.0 banner contains no wildcard address', warn.out(), '0.0.0.0');
      const warnInstances = JSON.parse(runCli(ctx.binary, ['instances', '--json'], { MIRADOR_CONFIG_DIR: cfgWarn }).stdout);
      t.eq('instances main address uses the resolved IPv4', warnInstances.find((row) => row.unit === 'warn')?.main_origin, warn.record.main_origin);
      t.eq('0.0.0.0 listener is reachable via the resolved IPv4', (await fetch(`http://${warnUrl.hostname}:${warnPort}/hello.md`)).status, 200);
      t.eq('0.0.0.0 listener is reachable via loopback', (await fetch(`http://127.0.0.1:${warnPort}/hello.md`)).status, 200);
      await stopChild(warn.child);

      // --- startup validation order and side effects ---
      for (const [unitName, extraArgs, expected] of [
        ['inv-root', ['--root', join(temp, 'missing-root')], '无法解析根目录'],
        ['inv-limit', ['--root', root, '--archive-max-bytes', '0'], '压缩包最大体积上限必须大于 0'],
        ['inv-tls', ['--root', root, '--tls-cert', join(temp, 'no-cert.pem'), '--tls-key', join(temp, 'no-key.pem')], '无法读取 TLS 证书'],
      ]) {
        const badCfg = join(temp, `cfg-${unitName}`);
        const failed = runCli(
          ctx.binary,
          ['run', unitName, ...extraArgs, '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: badCfg },
        );
        t.eq(`${unitName} fails before binding`, failed.status, 1);
        t.includes(`${unitName} error text`, failed.stderr, expected);
        t.eq(`${unitName} leaves run.lock`, existsSync(join(badCfg, 'instances', unitName, 'run.lock')), true);
        t.eq(`${unitName} writes no settings`, existsSync(join(badCfg, 'instances', unitName, 'settings.toml')), false);
        t.eq(`${unitName} writes no trust`, existsSync(join(badCfg, 'trust.toml')), false);
        t.eq(`${unitName} writes no runtime record`, (await readRecords(badCfg)).length, 0);
      }
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};
