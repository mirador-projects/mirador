#!/usr/bin/env node
// 文档引用漂移门禁：调用本机 Repowise 的 doc-drift --check（直接读工作树，无需索引或模型）。
// 只校验可解析的路径/链接/锚点/命令引用（置信度约 >=0.70 才报），不检查符号、代码行为或散文真伪；
// 失效引用失败；示例或历史引用用 <!-- repowise-drift-ignore --> 标记。

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const home = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'repowise.exe' : 'repowise');
const candidates = [process.env.REPOWISE_BIN, home, 'repowise'].filter(Boolean);
const bin = candidates.find((candidate) => candidate === 'repowise' || existsSync(candidate));
if (!bin) {
  console.error('doc drift: Repowise not found; install it with: uv tool install --python 3.12 repowise==0.66.0');
  process.exit(1);
}
const result = spawnSync(bin, ['doc-drift', '--check'], { cwd: ROOT, encoding: 'utf8' });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) {
  console.error(`doc drift: cannot run Repowise (${result.error.message}); install with: uv tool install --python 3.12 repowise==0.66.0`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`doc drift: failed (${result.status}); fix the findings or mark intentional examples with <!-- repowise-drift-ignore -->`);
  process.exit(result.status ?? 1);
}
console.log('doc drift: ok (Repowise doc-drift --check)');
