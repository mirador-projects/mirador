// ARC-03: budgets, cache configuration and archive error classification.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort, withServer } from '../../support/harness.mjs';
import { docRequest, rawFetch, unlockArchive } from './_browse-helpers.mjs';
import {
  KIB,
  MIB,
  buildStoredZip,
  buildTarGz,
  highEntropyTextOfSize,
  writeFixtureFiles,
} from './_browse-large-fixtures.mjs';

export async function arc03(t, ctx) {
  const root = ctx.fixtureRoot;
  const binary = ctx.binary;

  // Archive budgets reject zero at startup for every tunable knob.
  const cliConfig = await mkdtemp(join(tmpdir(), 'mirador-arc03-cli-'));
  try {
    for (const [flag, expected] of [
      ['--archive-max-bytes', '压缩包最大体积'],
      ['--archive-max-extracted-bytes', '压缩包解压后总量'],
      ['--archive-max-entries', '压缩包最多条目数'],
      ['--archive-max-entry-bytes', '压缩包单条目大小'],
      ['--archive-cache-bytes', '压缩包解压缓存'],
    ]) {
      const run = spawnSync(
        binary,
        ['run', 'bad-limit', '--root', root, '--host', '127.0.0.1', '--port', String(await freePort()), flag, '0'],
        { env: { ...process.env, MIRADOR_CONFIG_DIR: cliConfig }, encoding: 'utf8', timeout: 8000 },
      );
      t.eq(`${flag} 0 is rejected`, run.status !== 0, true);
      t.includes(`${flag} 0 error names the field`, `${run.stderr}${run.stdout}`, expected);
    }
  } finally {
    await rm(cliConfig, { recursive: true, force: true }).catch(() => {});
  }

  await withServer({ root, noSettings: true }, async (server) => {
    // Preview error pages: classified copy, concrete budgets, no decoder text.
    const highDict = await rawFetch(`${server.url}/high-dict.tar.xz/`);
    t.eq('high-dict tar.xz status', highDict.status, 400);
    t.includes('high-dict tar.xz title', highDict.text, '<h1>压缩包超出资源限制</h1>');
    t.includes('high-dict tar.xz memory copy', highDict.text, '压缩包解压所需的内存超过了当前限制。');
    t.includes('high-dict tar.xz advice', highDict.text, '资源限制');
    t.excludes('high-dict tar.xz hides mem_limit', highDict.text, 'mem_limit');
    t.excludes('high-dict tar.xz hides raw decoder text', highDict.text, 'tar.xz 条目读取失败');

    const multiDisk = await rawFetch(`${server.url}/encrypted-multidisk.zip/`);
    t.eq('multi-disk zip status', multiDisk.status, 400);
    t.includes('multi-disk zip title', multiDisk.text, '<h1>暂不支持分卷压缩包</h1>');
    t.includes('multi-disk zip advice', multiDisk.text, '合并为一个完整压缩包');
    t.excludes('multi-disk zip hides raw decoder text', multiDisk.text, 'Multi-disk');
    t.excludes('multi-disk zip is not a password prompt', multiDisk.text, 'archive-unlock-dialog');
    t.excludes('multi-disk zip is not a password error', multiDisk.text, '密码不正确');

    const corrupt = await rawFetch(`${server.url}/encrypted-corrupt.zip/`);
    t.eq('corrupt encrypted zip status', corrupt.status, 400);
    t.includes('corrupt encrypted zip title', corrupt.text, '<h1>压缩包已损坏或不完整</h1>');
    t.excludes('corrupt encrypted zip hides raw EOCD text', corrupt.text, 'Could not find EOCD');
    t.excludes('corrupt encrypted zip hides content', corrupt.text, 'AES ZIP 秘密');

    const evil = await rawFetch(`${server.url}/evil.zip/`);
    t.eq('evil zip status', evil.status, 400);
    t.includes('evil zip path-safety title', evil.text, '<h1>压缩包内路径不安全</h1>');
    t.includes('evil zip explains the escape', evil.text, '压缩包包含越界路径');
    const duplicateTar = await rawFetch(`${server.url}/duplicate.tar/`);
    t.eq('duplicate tar is rejected', duplicateTar.status, 400);
    t.includes('duplicate tar explains the duplicate path', duplicateTar.text, '压缩包包含重复路径');
    // ZIP duplicates are rejected before extraction (central-directory duplicate flag).
    const duplicateZip = await rawFetch(`${server.url}/duplicate.zip/`);
    t.eq('duplicate zip is rejected like tar', duplicateZip.status, 400);
    t.includes('duplicate zip explains the duplicate path', duplicateZip.text, '压缩包包含重复路径');
    t.includes('duplicate zip path-safety title', duplicateZip.text, '<h1>压缩包内路径不安全</h1>');

    const unsupportedVersion = await rawFetch(`${server.url}/unsupported-version.7z/`);
    t.eq('unsupported 7z version status', unsupportedVersion.status, 400);
    t.includes('unsupported 7z version title', unsupportedVersion.text, '<h1>暂不支持这种压缩格式</h1>');
    t.excludes('unsupported 7z version hides raw error', unsupportedVersion.text, 'UnsupportedVersion');
    // ZIP unsupported compression method maps to the explicit unsupported-format copy;
    // raw decoder text stays hidden.
    const unsupportedMethod = await rawFetch(`${server.url}/unsupported-method.zip/`);
    t.eq('unsupported zip method status', unsupportedMethod.status, 400);
    t.includes('unsupported zip method title', unsupportedMethod.text, '<h1>暂不支持这种压缩格式</h1>');
    t.includes('unsupported zip method explains unsupported compression', unsupportedMethod.text, '这个压缩包使用了当前不支持的格式或压缩方式。');
    t.excludes('unsupported zip method hides raw decoder text', unsupportedMethod.text, 'compression method');
    const garbage = await rawFetch(`${server.url}/garbage.7z/`);
    t.eq('garbage 7z status', garbage.status, 400);
    t.includes('garbage 7z generic title', garbage.text, '<h1>无法预览压缩包</h1>');
    t.excludes('garbage 7z hides raw signature text', garbage.text, 'BadSignature');

    const brokenZip = await rawFetch(`${server.url}/broken.zip/`);
    t.includes('broken zip is classified corrupt', brokenZip.text, '<h1>压缩包已损坏或不完整</h1>');
    const brokenTar = await rawFetch(`${server.url}/broken.tar.gz/`);
    t.includes('broken tar.gz is classified corrupt', brokenTar.text, '<h1>压缩包已损坏或不完整</h1>');
    const underdeclared = await rawFetch(`${server.url}/underdeclared.zip/`);
    t.eq('under-declared zip status', underdeclared.status, 400);
    t.includes('under-declared zip generic title', underdeclared.text, '<h1>无法预览压缩包</h1>');

    const budget = await rawFetch(`${server.url}/nested-budget.zip/big.tar/`);
    t.eq('nested budget error is 413', budget.status, 413);
    t.includes('budget error title', budget.text, '<h1>压缩包超出资源限制</h1>');
    t.includes('budget error keeps the concrete size', budget.text, '压缩包单个条目超过 100 MB 上限');
    t.includes('budget error offers history back', budget.text, 'data-history-back');
    t.includes('budget error offers home', budget.text, '返回首页');
    const sample = await rawFetch(`${server.url}/sample.zip/`);
    t.eq('archive without budget errors still previews', sample.status, 200);

    // JSON unlock errors keep the structured envelope and redact raw text.
    for (const [target, expectedStatus, title, raw] of [
      ['encrypted-multidisk.zip/', 400, '暂不支持分卷压缩包', 'Multi-disk'],
      ['encrypted-corrupt.zip/', 400, '压缩包已损坏或不完整', 'EOCD'],
      ['high-dict.tar.xz/', 400, '压缩包超出资源限制', 'mem_limit'],
      ['unsupported-version.7z/', 400, '暂不支持这种压缩格式', 'UnsupportedVersion'],
      ['garbage.7z/', 400, '无法预览压缩包', 'BadSignature'],
      ['nested-budget.zip/big.tar/', 413, '压缩包超出资源限制', 'big.tar'],
    ]) {
      const res = await unlockArchive(server.url, target, 'candidate-pass');
      t.eq(`unlock JSON ${target} status`, res.status, expectedStatus);
      t.eq(`unlock JSON ${target} status field`, res.json?.status, 'error');
      t.eq(`unlock JSON ${target} title`, res.json?.title, title);
      t.eq(`unlock JSON ${target} sets no cookie`, res.setCookie, '');
      t.excludes(`unlock JSON ${target} hides raw decoder text`, res.text, raw);
      t.eq(`unlock JSON ${target} has advice`, Boolean(res.json?.advice), true);
    }
  });

  // Configurable budgets and cache: exact 413 messages through the real binary.
  for (const [args, expected] of [
    [['--archive-max-bytes', '100'], '压缩包超过 100 字节 上限'],
    [['--archive-max-entries', '2'], '压缩包条目超过 2 个'],
    [['--archive-max-entry-bytes', '30'], '压缩包单个条目超过 30 字节 上限'],
    [['--archive-max-extracted-bytes', '300'], '压缩包解压后超过 300 字节 上限'],
  ]) {
    await withServer({ root, noSettings: true, extraArgs: args }, async (server) => {
      const res = await rawFetch(`${server.url}/sample.zip/`);
      t.eq(`budget ${args.join(' ')} returns 413`, res.status, 413);
      t.includes(`budget ${args.join(' ')} title`, res.text, '<h1>压缩包超出资源限制</h1>');
      t.includes(`budget ${args.join(' ')} concrete message`, res.text, expected);
      t.excludes(`budget ${args.join(' ')} is not a plain 404`, res.text, '这个文件不存在');
    });
  }
  // A single extraction larger than the cache budget is still served (and
  // reused) rather than evicted immediately.
  await withServer({ root, noSettings: true, extraArgs: ['--archive-cache-bytes', '1'] }, async (server) => {
    const first = await docRequest(`${server.url}/sample.zip/docs/a.md`);
    t.eq('tiny cache still serves archive entries', [first.status, first.text.includes('<article')], [200, true]);
    const second = await docRequest(`${server.url}/sample.zip/docs/a.md`);
    t.eq('tiny cache keeps serving the same entry', [second.status, second.text.includes('Archive A')], [200, true]);
    t.eq('tiny cache still lists the archive root', (await rawFetch(`${server.url}/sample.zip/`)).status, 200);
  });

  // Real multi-MB archives generated into the temp root at run time (never
  // committed). Payloads are real deterministic text with end markers:
  //   big.zip     stored ZIP: big-a.txt + big-b.txt, ~1.5 MiB each (~3.0 MiB)
  //   many.zip    stored ZIP: 24 real notes/note-NN.txt entries (~0.7 KiB each)
  //   big.tar.gz  real ustar+gzip: tar-a.txt + tar-b.txt, ~1.75 MiB each
  //               (gzip container ~2.4 MiB; ZIP vs tar decompress differently)
  // Budgets below are lowered near these real sizes: container 2M, single
  // entry 1M, extracted total 2M, entries 20.
  const bigA = highEntropyTextOfSize({ targetBytes: Math.round(1.5 * MIB), seed: 101, prefix: 'big-a', endMarker: 'BIG_A_END' });
  const bigB = highEntropyTextOfSize({ targetBytes: Math.round(1.5 * MIB), seed: 102, prefix: 'big-b', endMarker: 'BIG_B_END' });
  const tarA = highEntropyTextOfSize({ targetBytes: Math.round(1.75 * MIB), seed: 111, prefix: 'tar-a', endMarker: 'TAR_A_END' });
  const tarB = highEntropyTextOfSize({ targetBytes: Math.round(1.75 * MIB), seed: 112, prefix: 'tar-b', endMarker: 'TAR_B_END' });
  const notes = Array.from({ length: 24 }, (_, index) => {
    const id = String(index + 1).padStart(2, '0');
    return {
      name: `notes/note-${id}.txt`,
      data: highEntropyTextOfSize({ targetBytes: 700, seed: 300 + index, prefix: `note-${id}`, endMarker: `NOTE_${id}_END` }),
    };
  });
  const bigZip = buildStoredZip([{ name: 'big-a.txt', data: bigA }, { name: 'big-b.txt', data: bigB }]);
  const manyZip = buildStoredZip(notes);
  const bigTarGz = buildTarGz([{ name: 'tar-a.txt', data: tarA }, { name: 'tar-b.txt', data: tarB }]);
  await writeFixtureFiles(root, { 'big.zip': bigZip, 'many.zip': manyZip, 'big.tar.gz': bigTarGz });
  t.eq('generated real large ZIP is stored multi-MB content with end markers', [bigZip.length > 2.9 * MIB && bigZip.length < 3.2 * MIB, bigA.toString('utf8').endsWith('END BIG_A_END'), bigB.toString('utf8').endsWith('END BIG_B_END')], [true, true, true]);
  t.eq('generated real 24-entry ZIP and tar.gz sit above the lowered budgets', [notes.length, manyZip.length > 10 * KIB, bigTarGz.length > 2 * MIB && bigTarGz.length < 3.5 * MIB], [24, true, true]);

  // Real ZIP payloads against real container / single-entry / extracted-total budgets.
  for (const [args, expected] of [
    [['--archive-max-bytes', '2M'], '压缩包超过 2 MB 上限'],
    [['--archive-max-entry-bytes', '1M'], '压缩包单个条目超过 1 MB 上限'],
    [['--archive-max-extracted-bytes', '2M'], '压缩包解压后超过 2 MB 上限'],
  ]) {
    await withServer({ root, noSettings: true, extraArgs: args }, async (server) => {
      const res = await rawFetch(`${server.url}/big.zip/`);
      t.eq(`real ZIP budget ${args.join(' ')} returns 413`, res.status, 413);
      t.includes(`real ZIP budget ${args.join(' ')} title`, res.text, '<h1>压缩包超出资源限制</h1>');
      t.includes(`real ZIP budget ${args.join(' ')} concrete message`, res.text, expected);
      t.excludes(`real ZIP budget ${args.join(' ')} is not a plain 404`, res.text, '这个文件不存在');
    });
  }
  await withServer({ root, noSettings: true, extraArgs: ['--archive-max-entries', '20'] }, async (server) => {
    const res = await rawFetch(`${server.url}/many.zip/`);
    t.eq('real 24-entry ZIP over --archive-max-entries 20 returns 413', res.status, 413);
    t.includes('real 24-entry ZIP entry-count message', res.text, '压缩包条目超过 20 个');
    t.excludes('real 24-entry ZIP entry-count error hides the entry list', res.text, 'note-24.txt');
  });

  // Real tar.gz payloads go through a different decompression path; the same
  // lowered budgets still reject with concrete sizes.
  for (const [args, expected] of [
    [['--archive-max-bytes', '2M'], '压缩包超过 2 MB 上限'],
    [['--archive-max-entry-bytes', '1M'], '压缩包单个条目超过 1 MB 上限'],
    [['--archive-max-extracted-bytes', '2M'], '压缩包解压后超过 2 MB 上限'],
  ]) {
    await withServer({ root, noSettings: true, extraArgs: args }, async (server) => {
      const res = await rawFetch(`${server.url}/big.tar.gz/`);
      t.eq(`real tar.gz budget ${args.join(' ')} returns 413`, res.status, 413);
      t.includes(`real tar.gz budget ${args.join(' ')} title`, res.text, '<h1>压缩包超出资源限制</h1>');
      t.includes(`real tar.gz budget ${args.join(' ')} concrete message`, res.text, expected);
    });
  }

  // Large container and entry downloads match the exact bytes written to disk.
  // `Accept-Encoding: identity` keeps the server's own `Content-Length` visible
  // (compressed transfer would legitimately omit it); the default fetch below
  // proves the same bytes arrive through transparent HTTP compression.
  const identity = { headers: { 'accept-encoding': 'identity' } };
  await withServer({ root, noSettings: true }, async (server) => {
    const diskZip = await readFile(join(root, 'big.zip'));
    const zipRes = await rawFetch(`${server.url}/big.zip?download=1`, identity);
    t.eq('real large ZIP container download is an attachment', [zipRes.status, (zipRes.headers.get('content-disposition') || '').includes('attachment')], [200, true]);
    t.eq('real large ZIP container Content-Length equals disk size', [zipRes.headers.get('content-length'), String(diskZip.length), zipRes.buffer.length], [String(diskZip.length), String(diskZip.length), diskZip.length]);
    t.eq('real large ZIP container bytes match disk', zipRes.buffer.equals(diskZip), true);
    t.eq('real large ZIP container arrives intact through default HTTP compression', (await rawFetch(`${server.url}/big.zip?download=1`)).buffer.equals(diskZip), true);

    const diskTar = await readFile(join(root, 'big.tar.gz'));
    const tarRes = await rawFetch(`${server.url}/big.tar.gz?download=1`, identity);
    t.eq('real large tar.gz container download Content-Length and bytes match disk', [tarRes.status, tarRes.headers.get('content-length'), tarRes.buffer.equals(diskTar)], [200, String(diskTar.length), true]);

    const entryRes = await rawFetch(`${server.url}/big.zip/big-a.txt?download=1`, identity);
    t.eq('real 1.5 MiB ZIP entry download returns exact bytes', [entryRes.status, entryRes.headers.get('content-length'), entryRes.buffer.equals(bigA)], [200, String(bigA.length), true]);
    const note = notes[23];
    const noteRes = await rawFetch(`${server.url}/many.zip/${note.name}?download=1`, identity);
    t.eq('real 24-entry ZIP keeps each entry payload separable', [noteRes.status, noteRes.headers.get('content-length'), noteRes.buffer.equals(note.data), noteRes.buffer.toString('utf8').endsWith('END NOTE_24_END')], [200, String(note.data.length), true, true]);
  });

  // A real multi-MB entry is still served and reused under a 1-byte cache
  // budget (single-entry extraction is retained rather than evicted at once).
  await withServer({ root, noSettings: true, extraArgs: ['--archive-cache-bytes', '1'] }, async (server) => {
    const first = await rawFetch(`${server.url}/big.zip/big-a.txt?download=1`, identity);
    const second = await rawFetch(`${server.url}/big.zip/big-a.txt?download=1`, identity);
    t.eq('tiny cache still serves a real 1.5 MiB ZIP entry twice', [first.status, first.buffer.equals(bigA), second.status, second.buffer.equals(bigA)], [200, true, 200, true]);
    t.eq('tiny cache real ZIP entry keeps its exact Content-Length', [first.headers.get('content-length'), String(bigA.length)], [String(bigA.length), String(bigA.length)]);
    const tarEntry = await rawFetch(`${server.url}/big.tar.gz/tar-a.txt?download=1`, identity);
    t.eq('tiny cache still serves a real 1.75 MiB tar.gz entry', [tarEntry.status, tarEntry.buffer.equals(tarA), tarEntry.headers.get('content-length'), String(tarA.length)], [200, true, String(tarA.length), String(tarA.length)]);
    t.eq('tiny cache still lists the real large archives', [(await rawFetch(`${server.url}/big.zip/`)).status, (await rawFetch(`${server.url}/big.tar.gz/`)).status], [200, 200]);
  });
  // Real high-dictionary 7z: generated at runtime with the real 7z binary so
  // the 128 MiB decoder memory cap is exercised by a genuine archive, not a
  // hand-crafted header. Missing 7z is an explicit failure (no silent skip).
  const sevenZip = spawnSync('7z', ['i'], { encoding: 'utf8' });
  if (sevenZip.error || sevenZip.status !== 0) {
    throw new Error(`7z is required for ARC-03 real high-dictionary coverage: ${sevenZip.error?.message || sevenZip.stdout || sevenZip.stderr}`);
  }
  const highDictDir = join(ctx.fixtureTempDir, 'high-dict-7z');
  await mkdir(highDictDir, { recursive: true });
  // 7z shrinks LZMA2's dictionary to fit the input: a small payload even with
  // -md=256m lands at LZMA2:12 (~4 KiB). A real 200 MiB text payload keeps the
  // requested 256 MiB dictionary (LZMA2:28), above the 128 MiB decoder cap.
  // Repeated lines plus an end marker compress in under a second (~30 KiB
  // archive); the payload is removed before the server starts.
  const payload = join(highDictDir, 'payload.txt');
  const endMarker = 'HIGH-DICT-7Z-END-MARKER\n';
  const line = Buffer.from('HIGH-DICT-7Z real payload line: mirador archive memory budget coverage.\n');
  const block = Buffer.concat(Array.from({ length: 1024 }, () => line));
  const payloadSize = 200 * MIB;
  const handle = await open(payload, 'w');
  try {
    let written = 0;
    while (written + block.length <= payloadSize - endMarker.length) {
      await handle.write(block);
      written += block.length;
    }
    await handle.write(Buffer.from(endMarker));
  } finally {
    await handle.close();
  }
  const built = spawnSync(
    '7z',
    ['a', '-t7z', '-m0=lzma2:d=256m', '-mx=1', join(highDictDir, 'high-dict.7z'), payload],
    { encoding: 'utf8', timeout: 60000 },
  );
  if (built.status !== 0) {
    throw new Error(`7z high-dictionary generation failed: ${built.error?.message || built.stdout || built.stderr}`);
  }
  // Verify the generated archive itself is valid (real tool, no hand-crafted
  // header); this also proves the end marker payload survived encoding.
  const verified = spawnSync('7z', ['t', join(highDictDir, 'high-dict.7z')], { encoding: 'utf8', timeout: 60000 });
  if (verified.status !== 0) {
    throw new Error(`7z high-dictionary archive failed its own test: ${verified.error?.message || verified.stdout || verified.stderr}`);
  }
  await rm(payload, { force: true });
  const header = spawnSync('7z', ['l', '-slt', join(highDictDir, 'high-dict.7z')], { encoding: 'utf8', timeout: 30000 });
  const method = /^Method = (LZMA2:[^\n]+)$/m.exec(header.stdout)?.[1] ?? '';
  const dictMatch = /^LZMA2:(\d+)([mkg]?)$/i.exec(method);
  const dictBytes = dictMatch
    ? dictMatch[2]
      ? Number(dictMatch[1]) * (dictMatch[2].toLowerCase() === 'm' ? MIB : dictMatch[2].toLowerCase() === 'k' ? KIB : 1024 * MIB)
      : 2 ** Number(dictMatch[1])
    : 0;
  t.eq('real high-dictionary 7z actually uses a dictionary above the 128 MiB cap', dictBytes >= 128 * MIB, true);
  await withServer({ root: highDictDir, noSettings: true }, async (server) => {
    const high = await rawFetch(`${server.url}/high-dict.7z/`);
    t.eq('real high-dictionary 7z status', high.status, 400);
    t.includes('real high-dictionary 7z memory title', high.text, '<h1>压缩包超出资源限制</h1>');
    t.includes('real high-dictionary 7z memory copy', high.text, '压缩包解压所需的内存超过了当前限制。');
    t.eq('real high-dictionary 7z memory advice mentions resource limit', high.text.includes('资源限制'), true);
  });

  // Encrypted archives must not report path-safety/file-conflict failures as a
  // wrong password: only payload-read failures are mapped to BadPassword.
  // A crafted 7z entry name containing "超过"/"上限" must not be mistaken for a
  // budget error or leak the decoder's raw text/temp path.
  const encRoot = join(ctx.fixtureTempDir, 'encrypted-path-errors');
  const stageA = join(encRoot, 'stage-a');
  const stageB = join(encRoot, 'stage-b');
  const stageC = join(encRoot, 'stage-c');
  const stageD = join(encRoot, 'stage-d');
  await mkdir(stageA, { recursive: true });
  await mkdir(join(stageB, 'block'), { recursive: true });
  await mkdir(join(stageC, 'docs'), { recursive: true });
  await mkdir(join(stageD, '超过上限'), { recursive: true });
  await writeFile(join(stageD, '超过上限', 'evil.txt'), 'must not escape\n');
  await writeFile(join(stageA, 'block'), 'file occupying a directory name\n');
  await writeFile(join(stageB, 'block', 'evil.txt'), 'must not escape\n');
  await writeFile(join(stageC, 'docs', 'a.md'), '# docs\n');
  const canSymlink = process.platform !== 'win32';
  if (canSymlink) await symlink('docs', join(stageC, '超过上限'));
  const run7z = (args, cwd) => {
    const result = spawnSync('7z', args, { cwd, encoding: 'utf8', timeout: 30000 });
    if (result.status !== 0) {
      throw new Error(`7z ${args.join(' ')} failed: ${result.error?.message || result.stdout || result.stderr}`);
    }
  };
  run7z(['a', '-tzip', '-psecret', '-mem=ZipCrypto', join(encRoot, 'enc-conflict.zip'), 'block'], stageA);
  run7z(['a', '-tzip', '-psecret', '-mem=ZipCrypto', join(encRoot, 'enc-conflict.zip'), 'block/evil.txt'], stageB);
  run7z(['a', '-t7z', '-psecret', join(encRoot, 'enc-conflict.7z'), 'block'], stageA);
  run7z(['a', '-t7z', '-psecret', join(encRoot, 'enc-conflict.7z'), 'block/evil.txt'], stageB);
  if (canSymlink) {
    run7z(['a', '-t7z', '-snl', join(encRoot, 'leak.7z'), '超过上限'], stageC);
    run7z(['a', '-t7z', '-snl', join(encRoot, 'leak.7z'), '超过上限/evil.txt'], stageD);
  }

  await withServer({ root: encRoot, noSettings: true }, async (server) => {
    for (const target of ['enc-conflict.zip/', 'enc-conflict.7z/']) {
      const res = await unlockArchive(server.url, target, 'secret');
      t.eq(`encrypted path conflict ${target} is a 400 error, not a password prompt`, [res.status, res.json?.status], [400, 'error']);
      t.excludes(`encrypted path conflict ${target} does not blame the password`, res.text, '密码不正确');
      t.excludes(`encrypted path conflict ${target} hides decoder text`, res.text, '7z 解压失败');
      t.excludes(`encrypted path conflict ${target} hides entry content`, res.text, 'must not escape');
      t.eq(`encrypted path conflict ${target} keeps a structured title`, Boolean(res.json?.title), true);
    }
    if (canSymlink) {
      const leak = await rawFetch(`${server.url}/leak.7z/`);
      t.eq('crafted 7z entry name is a 400 error, not a resource-limit page', leak.status, 400);
      t.excludes('crafted 7z entry name does not become a resource-limit copy', leak.text, '压缩包超出资源限制');
      t.excludes('crafted 7z entry name hides raw decoder text', leak.text, 'entry path contains a link');
      t.excludes('crafted 7z entry name hides the 7z wrapper', leak.text, '7z 解压失败');
      t.excludes('crafted 7z entry name hides the extraction temp path', leak.text, 'mirador-archive-');
      t.excludes('crafted 7z entry name hides the entry name in copy', leak.text, '超过上限');
    } else {
      t('crafted 7z symlink fixture is skipped on Windows (no symlink privilege; CI Windows does not run integration)', true);
    }
  });

}
