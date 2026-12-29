import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSelfSignedCert } from '../../support/harness.mjs';
import {
  existsSync,
  freePort,
  httpsRequest,
  readRecords,
  firstRoot,
  readSettings,
  realpath,
  runCli,
  startRun,
  stopChild,
} from './_runtime-helpers.mjs';

export const feature = {
  id: 'RUN-04',
  title: '--from 复制运行单元与托管 TLS',
  browser: false,
  async run(t, ctx) {
    const children = [];
    const start = async (args, configDir, options = {}) => {
      const started = await startRun(ctx.binary, args, { configDir, ...options });
      children.push(started.child);
      return started;
    };
    const rootA = await realpath(ctx.fixtureRoot);
    const temp = ctx.fixtureTempDir;
    const rootB = join(temp, 'root-b');
    await mkdir(rootB, { recursive: true });
    await writeFile(join(rootB, 'hello.md'), '# Root B\n');
    await writeFile(join(rootB, 'page.html'), '<!doctype html><html><body><h1>RUN-04 HTML</h1></body></html>\n');
    const canonicalRootB = await realpath(rootB);
    const certs = join(temp, 'certs');
    await mkdir(certs, { recursive: true });
    const selfSigned = createSelfSignedCert(certs);
    try {
      // --- managed TLS + settings copy + explicit overlay + plugins ---
      const cfg1 = join(temp, 'cfg-managed');
      await mkdir(cfg1, { recursive: true });
      const cfg1Canon = await realpath(cfg1);
      const src1Tls = join(cfg1Canon, 'instances', 'src1', 'tls');
      await mkdir(src1Tls, { recursive: true });
      await copyFile(selfSigned.cert, join(src1Tls, 'cert.pem'));
      await copyFile(selfSigned.key, join(src1Tls, 'key.pem'));
      const port1 = await freePort();
      const src1 = await start(
        [
          'run', 'src1', '--root', rootA, '--host', '127.0.0.1', '--port', String(port1),
          '--max-preview', '7K', '--export-max-pages', '12',
          '--archive-max-depth', '3', '--folder-zip-max-bytes', '5M',
          '--tls-cert', join(src1Tls, 'cert.pem'), '--tls-key', join(src1Tls, 'key.pem'),
        ],
        cfg1,
      );
      t.eq('TLS source serves HTTPS', (await httpsRequest(`https://127.0.0.1:${port1}/`)).status, 200);
      let src1Settings = await readSettings(cfg1, 'src1');
      t.eq('TLS source stores managed cert path', src1Settings.fields.tls_cert, join(src1Tls, 'cert.pem'));
      await stopChild(src1.child);
      let src1Text = await readFile(src1Settings.path, 'utf8');
      await writeFile(src1Settings.path, `${src1Text}\n[plugins]\n"format-prettier" = false\n`);
      const sourceTextWithPlugin = await readFile(src1Settings.path, 'utf8');

      let port2 = await freePort();
      const dst1 = await start(
        [
          'run', 'dst1', '--from', 'src1', '--host', '127.0.0.1', '--port', String(port2),
          '--root', rootB, '--max-preview', '9K',
        ],
        cfg1,
      );
      let dst1Settings = await readSettings(cfg1, 'dst1');
      t.eq(
        '--from stores no removed search fields',
        ['search_max_groups', 'no_search'].some((key) => key in dst1Settings.fields),
        false,
      );
      t.eq('--from inherits export pages', dst1Settings.fields.export_max_pages, 12);
      t.eq('--from inherits folder zip limit', dst1Settings.fields.folder_zip_max_bytes, '5M');
      t.eq('--from inherits archive depth', dst1Settings.fields.archive_max_depth, 3);
      t.eq('--from explicit max-preview overrides source', dst1Settings.fields.max_preview, '9K');
      t.eq('--from explicit root overrides source', firstRoot(dst1Settings), canonicalRootB);
      t.eq('--from inherits plugin overrides', dst1Settings.text.includes('format-prettier = false'), true);
      t.eq(
        '--from rewrites managed TLS cert path to the target unit',
        dst1Settings.fields.tls_cert,
        join(cfg1Canon, 'instances', 'dst1', 'tls', 'cert.pem'),
      );
      t.eq(
        '--from rewrites managed TLS key path to the target unit',
        dst1Settings.fields.tls_key,
        join(cfg1Canon, 'instances', 'dst1', 'tls', 'key.pem'),
      );
      const dst1Cert = await readFile(dst1Settings.fields.tls_cert);
      const dst1Key = await readFile(dst1Settings.fields.tls_key);
      t.eq('managed TLS cert bytes are copied', dst1Cert.equals(await readFile(selfSigned.cert)), true);
      t.eq('managed TLS key bytes are copied', dst1Key.equals(await readFile(selfSigned.key)), true);
      t.eq('source TLS files remain in place', existsSync(join(src1Tls, 'cert.pem')) && existsSync(join(src1Tls, 'key.pem')), true);
      t.eq('source settings remain unchanged', await readFile(src1Settings.path, 'utf8'), sourceTextWithPlugin);
      t.eq('target starts over HTTPS after managed TLS copy', (await httpsRequest(`https://127.0.0.1:${port2}/hello.md`)).status, 200);
      t.eq(
        'target record omits removed trust fields',
        ['html_port', 'trusted', 'security_level'].some((key) => key in dst1.record),
        false,
      );
      t.eq('copying writes no trust config', existsSync(join(cfg1, 'trust.toml')), false);
      const copiedHtml = await httpsRequest(`https://127.0.0.1:${port2}/page.html`, {
        headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
      });
      t.eq('copied root serves HTML directly on the main origin', copiedHtml.status, 200);
      t.includes('copied root returns raw HTML', copiedHtml.body, 'RUN-04 HTML');
      await stopChild(dst1.child);

      // Same-root copy keeps the source root and serves HTML directly too.
      const portSame = await freePort();
      const sameRoot = await start(
        ['run', 'dst-same', '--from', 'src1', '--host', '127.0.0.1', '--port', String(portSame)],
        cfg1,
      );
      t.eq('same-root copy keeps the source root', firstRoot(await readSettings(cfg1, 'dst-same')), rootA);
      t.eq(
        'same-root copy record omits removed trust fields',
        ['html_port', 'trusted', 'security_level'].some((key) => key in sameRoot.record),
        false,
      );
      t.eq('same-root copy serves HTTPS', (await httpsRequest(`https://127.0.0.1:${portSame}/`)).status, 200);
      await stopChild(sameRoot.child);

      // --- external TLS paths are kept as-is and not copied ---
      const cfgExt = join(temp, 'cfg-ext');
      await mkdir(cfgExt, { recursive: true });
      const extDir = join(temp, 'external-certs');
      await mkdir(extDir, { recursive: true });
      await copyFile(selfSigned.cert, join(extDir, 'cert.pem'));
      await copyFile(selfSigned.key, join(extDir, 'key.pem'));
      const extCert = join(await realpath(extDir), 'cert.pem');
      const extKey = join(await realpath(extDir), 'key.pem');
      const portExtSrc = await freePort();
      const extSrc = await start(
        [
          'run', 'src-ext', '--root', rootA, '--host', '127.0.0.1', '--port', String(portExtSrc),
          '--max-preview', '5K', '--tls-cert', extCert, '--tls-key', extKey,
        ],
        cfgExt,
      );
      await stopChild(extSrc.child);
      const portExtDst = await freePort();
      const extDst = await start(
        ['run', 'dst-ext', '--from', 'src-ext', '--root', rootA, '--host', '127.0.0.1', '--port', String(portExtDst)],
        cfgExt,
      );
      const extSettings = await readSettings(cfgExt, 'dst-ext');
      t.eq('external TLS cert path is not rewritten', extSettings.fields.tls_cert, extCert);
      t.eq('external TLS key path is not rewritten', extSettings.fields.tls_key, extKey);
      t.eq('external TLS files are not copied into the target', existsSync(join(cfgExt, 'instances', 'dst-ext', 'tls')), false);
      t.eq('target with external TLS starts over HTTPS', (await httpsRequest(`https://127.0.0.1:${portExtDst}/`)).status, 200);
      await stopChild(extDst.child);

      // --- non-canonical managed TLS spelling is treated as external (lexical prefix) ---
      const cfgNon = join(temp, 'cfg-noncanonical');
      await mkdir(cfgNon, { recursive: true });
      const rawCfgNon = cfgNon;
      const canonicalCfgNon = await realpath(cfgNon);
      const src3TlsCanonical = join(canonicalCfgNon, 'instances', 'src3', 'tls');
      await mkdir(src3TlsCanonical, { recursive: true });
      await copyFile(selfSigned.cert, join(src3TlsCanonical, 'cert.pem'));
      await copyFile(selfSigned.key, join(src3TlsCanonical, 'key.pem'));
      let nonCanonicalCert = join(rawCfgNon, 'instances', 'src3', 'tls', 'cert.pem');
      let nonCanonicalKey = join(rawCfgNon, 'instances', 'src3', 'tls', 'key.pem');
      if (nonCanonicalCert === join(src3TlsCanonical, 'cert.pem')) {
        // On platforms where the temp path is already canonical, use a symlink alias
        // to the very same tls directory: the lexical prefix still differs.
        const alias = join(rawCfgNon, 'tls-alias');
        await symlinkDir(src3TlsCanonical, alias);
        nonCanonicalCert = join(alias, 'cert.pem');
        nonCanonicalKey = join(alias, 'key.pem');
      }
      const portNonSrc = await freePort();
      const nonSrc = await start(
        [
          'run', 'src-noncanon', '--root', rootA, '--host', '127.0.0.1', '--port', String(portNonSrc),
          '--tls-cert', nonCanonicalCert, '--tls-key', nonCanonicalKey,
        ],
        cfgNon,
      );
      const nonSrcSettings = await readSettings(cfgNon, 'src-noncanon');
      t.eq('source stores the non-canonical TLS spelling verbatim', nonSrcSettings.fields.tls_cert, nonCanonicalCert);
      await stopChild(nonSrc.child);
      const portNonDst = await freePort();
      const nonDst = await start(
        ['run', 'dst-noncanon', '--from', 'src-noncanon', '--root', rootA, '--host', '127.0.0.1', '--port', String(portNonDst)],
        cfgNon,
      );
      const nonDstSettings = await readSettings(cfgNon, 'dst-noncanon');
      t.eq('non-canonical TLS cert path is preserved as external', nonDstSettings.fields.tls_cert, nonCanonicalCert);
      t.eq('non-canonical TLS key path is preserved as external', nonDstSettings.fields.tls_key, nonCanonicalKey);
      t.eq('non-canonical TLS files are not copied', existsSync(join(cfgNon, 'instances', 'dst-noncanon', 'tls')), false);
      t.eq('target using non-canonical TLS starts over HTTPS', (await httpsRequest(`https://127.0.0.1:${portNonDst}/`)).status, 200);
      await stopChild(nonDst.child);

      // --- target exists / source missing / self source / invalid source / failed TLS copy ---
      const existsConflict = runCli(
        ctx.binary,
        ['run', 'src1', '--from', 'dst1', '--root', rootA, '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfg1 },
      );
      t.eq('--from to an existing target fails', existsConflict.status, 1);
      t.includes(
        '--from existing target explains the conflict',
        existsConflict.stderr,
        '运行单元已存在：src1，不能从其他运行单元创建新的同名运行单元',
      );
      t.eq('existing target settings are untouched', await readFile(src1Settings.path, 'utf8'), sourceTextWithPlugin);

      const cfgErr = join(temp, 'cfg-errors');
      let missing = runCli(
        ctx.binary,
        ['run', 'missing-dst', '--from', 'nosuch', '--root', rootA, '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from a missing source fails', missing.status, 1);
      t.includes('--from missing source error text', missing.stderr, '找不到运行单元：nosuch');
      t.eq(
        'failed --from leaves only run.lock in the target',
        JSON.stringify((await readdir(join(cfgErr, 'instances', 'missing-dst'))).sort()),
        JSON.stringify(['run.lock']),
      );
      t.eq('failed --from writes no target settings', existsSync(join(cfgErr, 'instances', 'missing-dst', 'settings.toml')), false);
      t.eq('failed --from writes no trust config', existsSync(join(cfgErr, 'trust.toml')), false);
      t.eq('failed --from writes no runtime record', (await readRecords(cfgErr)).length, 0);

      const selfCopy = runCli(
        ctx.binary,
        ['run', 'selfcopy', '--from', 'selfcopy', '--root', rootA, '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from source equal to a fresh target fails', selfCopy.status, 1);
      t.includes('--from self source reports the missing source', selfCopy.stderr, '找不到运行单元：selfcopy');
      t.eq(
        'self --from leaves only run.lock',
        JSON.stringify((await readdir(join(cfgErr, 'instances', 'selfcopy'))).sort()),
        JSON.stringify(['run.lock']),
      );

      const leftoverTarget = runCli(
        ctx.binary,
        ['run', 'missing-dst', '--from', 'src1', '--root', rootA, '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from to a directory with only run.lock is rejected as existing', leftoverTarget.status, 1);
      t.includes('leftover target explains the conflict', leftoverTarget.stderr, '运行单元已存在：missing-dst');

      const invalidSource = runCli(
        ctx.binary,
        ['run', 'invsrc', '--from', 'bad name', '--root', rootA, '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from an invalid source name fails', invalidSource.status, 1);
      t.includes('--from invalid source name error', invalidSource.stderr, '运行单元名只能包含');
      t.eq(
        'invalid source leaves only run.lock',
        JSON.stringify((await readdir(join(cfgErr, 'instances', 'invsrc'))).sort()),
        JSON.stringify(['run.lock']),
      );

      const errCanonical = await realpath(cfgErr);
      const brokenTls = join(errCanonical, 'instances', 'broken-src', 'tls');
      await mkdir(brokenTls, { recursive: true });
      await writeFile(
        join(errCanonical, 'instances', 'broken-src', 'settings.toml'),
        [
          'host = "127.0.0.1"',
          'port = 1234',
          `tls_cert = ${JSON.stringify(join(brokenTls, 'missing-cert.pem'))}`,
          `tls_key = ${JSON.stringify(join(brokenTls, 'missing-key.pem'))}`,
          '[roots]',
          `default = ${JSON.stringify(rootA)}`,
          '',
        ].join('\n'),
      );
      const brokenCopy = runCli(
        ctx.binary,
        ['run', 'broken-dst', '--from', 'broken-src', '--root', rootA, '--port', '0'],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('failed managed TLS copy fails the start', brokenCopy.status, 1);
      t.includes('failed TLS copy surfaces the OS error', brokenCopy.stderr, 'No such file or directory');
      const brokenEntries = (await readdir(join(cfgErr, 'instances', 'broken-dst'))).sort();
      t.eq('failed TLS copy leaves run.lock residue', brokenEntries.includes('run.lock'), true);
      t.eq('failed TLS copy leaves no target settings', existsSync(join(cfgErr, 'instances', 'broken-dst', 'settings.toml')), false);
      t.eq('failed TLS copy leaves no runtime record', (await readRecords(cfgErr)).filter((record) => record.profile === 'broken-dst').length, 0);
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};

async function symlinkDir(target, link) {
  const { symlink } = await import('node:fs/promises');
  await symlink(target, link);
}
