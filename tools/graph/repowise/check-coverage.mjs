#!/usr/bin/env node
// 校验 tracked Markdown 文档是否全部进入 Repowise 文档 section 索引。
// 仅本地检查（需要已初始化的 .repowise/ 索引）；不替代 repowise update 与确定性门禁。
// 用法：node tools/graph/repowise/check-coverage.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const BATCH_SIZE = 20;

function fail(message, code = 2) {
  console.error(message);
  process.exit(code);
}

function repowiseBin() {
  const home = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'repowise.exe' : 'repowise');
  const candidates = [process.env.REPOWISE_BIN, home, 'repowise'].filter(Boolean);
  const bin = candidates.find((candidate) => candidate === 'repowise' || existsSync(candidate));
  if (!bin) fail('找不到 Repowise；安装方式：uv tool install --python 3.12 repowise==0.66.0');
  return bin;
}

function readExcludePatterns() {
  const configPath = join(ROOT, '.repowise', 'config.yaml');
  if (!existsSync(configPath)) return [];
  const patterns = [];
  let inExclude = false;
  for (const line of readFileSync(configPath, 'utf8').split(/\r?\n/)) {
    if (/^exclude_patterns:\s*$/.test(line)) {
      inExclude = true;
      continue;
    }
    if (!inExclude) continue;
    const match = line.match(/^\s*-\s*(.+?)\s*$/);
    if (match) {
      const pattern = match[1].replace(/^['"]|['"]$/g, '');
      if (!pattern.startsWith('!')) patterns.push(pattern);
      continue;
    }
    if (line.trim() !== '') inExclude = false;
  }
  return patterns;
}

function isExcluded(path, patterns) {
  return patterns.some((pattern) => {
    if (pattern.endsWith('/')) return path.startsWith(pattern);
    return path === pattern || path.startsWith(pattern + '/');
  });
}

function trackedMarkdown() {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z', '--', '*.md'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    fail('无法列出 tracked Markdown：' + (result.stderr || result.error?.message || 'git 失败').trim());
  }
  return result.stdout.split('\0').filter(Boolean);
}

if (!existsSync(join(ROOT, '.repowise', 'state.json'))) {
  fail('Repowise 索引不存在：先按 tools/graph/repowise/README.md 初始化并运行 repowise update');
}
const bin = repowiseBin();
const excludes = readExcludePatterns();
const candidates = trackedMarkdown().filter((path) => !isExcluded(path, excludes));
if (candidates.length === 0) fail('没有可检查的 tracked Markdown 文档');

const missing = new Map();
for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
  const batch = candidates.slice(start, start + BATCH_SIZE);
  const result = spawnSync(bin, ['context', ...batch, '--format', 'json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    const detail = (result.stderr || result.error?.message || '').trim().slice(0, 500);
    fail('repowise context 调用失败：' + detail);
  }
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch (error) {
    fail('repowise context 输出不是有效 JSON：' + error.message);
  }
  for (const path of batch) {
    const target = data.targets?.[path];
    if (!target) missing.set(path, '未出现在 context 结果');
    else if (target.index_status) missing.set(path, target.index_status);
    else if (!target.title) missing.set(path, '缺少文档 section 标题');
  }
}

const specs = candidates.filter((path) => /^docs\/features\/[^/]+\/[^/]+\/[^/]+\.md$/.test(path));
const featureDocs = candidates.filter((path) => path.startsWith('docs/features/'));
const indexed = candidates.length - missing.size;
const specsIndexed = specs.filter((path) => !missing.has(path)).length;
const featureDocsIndexed = featureDocs.filter((path) => !missing.has(path)).length;
const summary = `tracked Markdown ${indexed}/${candidates.length}；docs/features 规范 ${specsIndexed}/${specs.length}（文档 ${featureDocsIndexed}/${featureDocs.length}）`;
if (missing.size > 0) {
  console.error(`Repowise 文档覆盖不足：${summary}`);
  for (const [path, reason] of [...missing].sort(([a], [b]) => a.localeCompare(b))) {
    console.error(`  - ${path}（${reason}）`);
  }
  process.exit(1);
}
console.log(`Repowise 文档覆盖通过：${summary}`);
