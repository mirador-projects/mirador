import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
  waitFor,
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
      const sameHtml = await httpsRequest(`https://127.0.0.1:${portSame}/page.html`, {
        headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
      });
      t.eq('same-root copy serves the fixture page.html directly', sameHtml.status, 200);
      t.includes('same-root copy returns the fixture raw HTML', sameHtml.body, 'RUN-04 HTML');
      await stopChild(sameRoot.child);

      // --- managed TLS copy keeps multi-root declaration order and explicit overrides ---
      const cfgMultiTls = join(temp, 'cfg-multi-tls');
      await mkdir(cfgMultiTls, { recursive: true });
      const cfgMultiCanon = await realpath(cfgMultiTls);
      const multiTlsDir = join(cfgMultiCanon, 'instances', 'src-multi', 'tls');
      await mkdir(multiTlsDir, { recursive: true });
      await copyFile(selfSigned.cert, join(multiTlsDir, 'cert.pem'));
      await copyFile(selfSigned.key, join(multiTlsDir, 'key.pem'));
      const multiSrcPort = await freePort();
      const multiSrc = await start(
        [
          'run', 'src-multi', '--root', `设计:${rootB}`, '--root', `文档:${rootA}`,
          '--host', '127.0.0.1', '--port', String(multiSrcPort),
          '--tls-cert', join(multiTlsDir, 'cert.pem'), '--tls-key', join(multiTlsDir, 'key.pem'),
          '--max-preview', '6K',
        ],
        cfgMultiTls,
      );
      t.eq('multi-root TLS source serves HTTPS', (await httpsRequest(`https://127.0.0.1:${multiSrcPort}/`)).status, 200);
      await stopChild(multiSrc.child);
      const multiSourceSettings = await readSettings(cfgMultiTls, 'src-multi');
      t.eq('multi-root TLS source stores roots in declaration order', multiSourceSettings.roots, [
        { name: '设计', path: canonicalRootB },
        { name: '文档', path: rootA },
      ]);
      const multiDstPort = await freePort();
      const multiDst = await start(
        ['run', 'dst-multi', '--from', 'src-multi', '--host', '127.0.0.1', '--port', String(multiDstPort)],
        cfgMultiTls,
      );
      const multiDstSettings = await readSettings(cfgMultiTls, 'dst-multi');
      t.eq(
        '--from with managed TLS keeps the source [roots] order',
        multiDstSettings.roots,
        multiSourceSettings.roots,
      );
      t.eq('--from with managed TLS keeps the source record roots order', multiDst.record.roots, multiSourceSettings.roots);
      t.eq(
        '--from with managed TLS rewrites the cert into the target tls dir',
        multiDstSettings.fields.tls_cert,
        join(cfgMultiCanon, 'instances', 'dst-multi', 'tls', 'cert.pem'),
      );
      t.eq(
        '--from with managed TLS rewrites the key into the target tls dir',
        multiDstSettings.fields.tls_key,
        join(cfgMultiCanon, 'instances', 'dst-multi', 'tls', 'key.pem'),
      );
      t.eq('multi-root copy starts over HTTPS', (await httpsRequest(`https://127.0.0.1:${multiDstPort}/`)).status, 200);
      await stopChild(multiDst.child);
      t.eq(
        'multi-root --from keeps the source settings unchanged',
        (await readSettings(cfgMultiTls, 'src-multi')).text,
        multiSourceSettings.text,
      );
      const multiOverridePort = await freePort();
      const multiOverride = await start(
        [
          'run', 'dst-multi-override', '--from', 'src-multi',
          '--root', `文档:${rootA}`, '--root', `设计:${rootB}`,
          '--host', '127.0.0.1', '--port', String(multiOverridePort),
        ],
        cfgMultiTls,
      );
      const multiOverrideSettings = await readSettings(cfgMultiTls, 'dst-multi-override');
      t.eq('--from with explicit multi --root replaces copied roots in new order', multiOverrideSettings.roots, [
        { name: '文档', path: rootA },
        { name: '设计', path: canonicalRootB },
      ]);
      t.eq(
        'explicit multi-root override still rewrites managed TLS paths',
        multiOverrideSettings.fields.tls_cert,
        join(cfgMultiCanon, 'instances', 'dst-multi-override', 'tls', 'cert.pem'),
      );
      t.eq('multi-root override starts over HTTPS', (await httpsRequest(`https://127.0.0.1:${multiOverridePort}/`)).status, 200);
      await stopChild(multiOverride.child);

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

      // --- non-canonical managed TLS spelling is canonicalized and treated as managed ---
      const cfgNon = join(temp, 'cfg-noncanonical');
      await mkdir(cfgNon, { recursive: true });
      const rawCfgNon = cfgNon;
      const canonicalCfgNon = await realpath(cfgNon);
      // The source unit's own tls/ directory, reached through a non-canonical
      // spelling (/var vs /private/var or a symlink alias); canonicalizing the
      // stored path must still recognize it as managed by the source.
      const srcNonTlsCanonical = join(canonicalCfgNon, 'instances', 'src-noncanon', 'tls');
      await mkdir(srcNonTlsCanonical, { recursive: true });
      await copyFile(selfSigned.cert, join(srcNonTlsCanonical, 'cert.pem'));
      await copyFile(selfSigned.key, join(srcNonTlsCanonical, 'key.pem'));
      let nonCanonicalCert = join(rawCfgNon, 'instances', 'src-noncanon', 'tls', 'cert.pem');
      let nonCanonicalKey = join(rawCfgNon, 'instances', 'src-noncanon', 'tls', 'key.pem');
      if (nonCanonicalCert === join(srcNonTlsCanonical, 'cert.pem')) {
        // On platforms where the temp path is already canonical, use a symlink alias
        // to the very same tls directory so the stored spelling is non-canonical.
        const alias = join(rawCfgNon, 'tls-alias');
        await symlinkDir(srcNonTlsCanonical, alias);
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
      t.eq(
        'non-canonical TLS cert path is recognized as managed and rewritten',
        nonDstSettings.fields.tls_cert,
        join(canonicalCfgNon, 'instances', 'dst-noncanon', 'tls', 'cert.pem'),
      );
      t.eq(
        'non-canonical TLS key path is recognized as managed and rewritten',
        nonDstSettings.fields.tls_key,
        join(canonicalCfgNon, 'instances', 'dst-noncanon', 'tls', 'key.pem'),
      );
      t.eq('non-canonical TLS files are copied', existsSync(join(cfgNon, 'instances', 'dst-noncanon', 'tls', 'cert.pem')) && existsSync(join(cfgNon, 'instances', 'dst-noncanon', 'tls', 'key.pem')), true);
      t.eq('canonicalized TLS copy keeps bytes', (await readFile(nonDstSettings.fields.tls_cert)).equals(await readFile(selfSigned.cert)), true);
      t.eq('target using non-canonical TLS starts over HTTPS', (await httpsRequest(`https://127.0.0.1:${portNonDst}/`)).status, 200);
      await stopChild(nonDst.child);

      // --- target exists / source missing / self source / invalid source / failed TLS copy ---
      const existsConflict = runCli(
        ctx.binary,
        ['run', 'src1', '--from', 'dst1', '--root', rootA, '--port', String(await freePort())],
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
        ['run', 'missing-dst', '--from', 'nosuch', '--root', rootA, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from a missing source fails', missing.status, 1);
      t.includes('--from missing source error text', missing.stderr, '找不到运行单元：nosuch');
      t.eq(
        'failed --from cleans its newly created target directory',
        existsSync(join(cfgErr, 'instances', 'missing-dst')),
        false,
      );
      t.eq('failed --from writes no target settings', existsSync(join(cfgErr, 'instances', 'missing-dst', 'settings.toml')), false);
      t.eq('failed --from writes no trust config', existsSync(join(cfgErr, 'trust.toml')), false);
      t.eq('failed --from writes no runtime record', (await readRecords(cfgErr)).length, 0);

      const selfCopy = runCli(
        ctx.binary,
        ['run', 'selfcopy', '--from', 'selfcopy', '--root', rootA, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from source equal to a fresh target fails', selfCopy.status, 1);
      t.includes('--from self source reports the missing source', selfCopy.stderr, '找不到运行单元：selfcopy');
      t.eq(
        'self --from cleans its newly created target directory',
        existsSync(join(cfgErr, 'instances', 'selfcopy')),
        false,
      );

      // Retrying the same target after a failed --from succeeds once the
      // source exists: no residual run.lock blocks it.
      const retrySource = join(cfgErr, 'instances', 'retry-src');
      await mkdir(retrySource, { recursive: true });
      await writeFile(
        join(retrySource, 'settings.toml'),
        `host = "127.0.0.1"\nport = 0\n\n[roots]\ndefault = ${JSON.stringify(rootA)}\n`,
      );
      const retryPort = await freePort();
      const retried = await start(
        ['run', 'missing-dst', '--from', 'retry-src', '--root', rootA, '--host', '127.0.0.1', '--port', String(retryPort)],
        cfgErr,
      );
      t.eq('retried --from starts after the earlier failure was cleaned', (await fetch(`http://127.0.0.1:${retryPort}/`)).status, 200);
      await stopChild(retried.child);
      await waitFor(async () => (await readRecords(cfgErr)).length === 0, { timeout: 5000 });
      await rm(join(cfgErr, 'instances', 'missing-dst'), { recursive: true, force: true });

      const invalidSource = runCli(
        ctx.binary,
        ['run', 'invsrc', '--from', 'bad name', '--root', rootA, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('--from an invalid source name fails', invalidSource.status, 1);
      t.includes('--from invalid source name error', invalidSource.stderr, '运行单元名只能包含');
      t.eq(
        'invalid source cleans its newly created target directory',
        existsSync(join(cfgErr, 'instances', 'invsrc')),
        false,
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
        ['run', 'broken-dst', '--from', 'broken-src', '--root', rootA, '--port', String(await freePort())],
        { MIRADOR_CONFIG_DIR: cfgErr },
      );
      t.eq('failed managed TLS copy fails the start', brokenCopy.status, 1);
      t.includes('failed TLS copy surfaces the OS error', brokenCopy.stderr, 'No such file or directory');
      t.eq(
        'failed TLS copy cleans its newly created target directory',
        existsSync(join(cfgErr, 'instances', 'broken-dst')),
        false,
      );
      t.eq('failed TLS copy leaves no target settings', existsSync(join(cfgErr, 'instances', 'broken-dst', 'settings.toml')), false);
      t.eq('failed TLS copy leaves no runtime record', (await readRecords(cfgErr)).filter((record) => record.profile === 'broken-dst').length, 0);

      // --- D14: a copied corrupt/legacy source stays on disk and cannot be retried ---
      const cfgCopyFail = join(temp, 'cfg-copy-fail');
      const copyFailCases = [
        [
          'legacy-src',
          'copied-legacy',
          `host = "127.0.0.1"\nport = 0\nroot = ${JSON.stringify(rootA)}\nmax_preview = "7K"\n`,
          ['--root', rootA],
          '运行单元配置仍是旧格式（root 字段）',
        ],
        [
          'corrupt-src',
          'copied-corrupt',
          'not = [valid\n',
          ['--root', rootA],
          '运行单元配置无法解析：',
        ],
        [
          'badroots-src',
          'copied-bad-roots',
          'host = "127.0.0.1"\nport = 0\nroots = "/srv/docs"\n',
          ['--root', rootA],
          '根目录配置无效：[roots] 必须是名称到路径的映射。',
        ],
        [
          'missingroot-src',
          'copied-missing-root',
          `host = "127.0.0.1"\nport = 0\n\n[roots]\ndefault = ${JSON.stringify(join(temp, 'gone-root'))}\n`,
          [],
          '无法解析根目录',
        ],
      ];
      for (const [sourceName, targetName, sourceText, extraArgs, expected] of copyFailCases) {
        const sourceDir = join(cfgCopyFail, 'instances', sourceName);
        await mkdir(sourceDir, { recursive: true });
        await writeFile(join(sourceDir, 'settings.toml'), sourceText);
        const failed = runCli(
          ctx.binary,
          ['run', targetName, '--from', sourceName, ...extraArgs, '--host', '127.0.0.1', '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: cfgCopyFail },
        );
        t.eq(`${targetName} fails after copying an invalid source`, failed.status, 1);
        t.includes(`${targetName} reports the strict-load error`, failed.stderr, expected);
        const targetDir = join(cfgCopyFail, 'instances', targetName);
        t.eq(
          `${targetName} keeps the copied settings bytes`,
          await readFile(join(targetDir, 'settings.toml'), 'utf8'),
          sourceText,
        );
        t.eq(`${targetName} leaves no backup of the copied settings`, existsSync(join(targetDir, 'settings.toml.bak')), false);
        t.eq(`${targetName} keeps run.lock after the failed load`, existsSync(join(targetDir, 'run.lock')), true);
        t.eq(`${targetName} writes no trust config`, existsSync(join(cfgCopyFail, 'trust.toml')), false);
        t.eq(
          `${targetName} writes no runtime record`,
          (await readRecords(cfgCopyFail)).filter((record) => record.profile === targetName).length,
          0,
        );
        const retry = runCli(
          ctx.binary,
          ['run', targetName, '--from', sourceName, ...extraArgs, '--host', '127.0.0.1', '--port', String(await freePort())],
          { MIRADOR_CONFIG_DIR: cfgCopyFail },
        );
        t.eq(`${targetName} cannot retry --from on the residual target`, retry.status, 1);
        t.includes(`${targetName} retry reports the existing target`, retry.stderr, `运行单元已存在：${targetName}`);
      }
    } finally {
      for (const child of children) await stopChild(child);
    }
  },
};

async function symlinkDir(target, link) {
  const { symlink } = await import('node:fs/promises');
  await symlink(target, link);
}
