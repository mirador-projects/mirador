// Generators for the real large archive/folder cases in ARC-03 and ARC-06.
// Large binaries are never committed: scenarios write these real bytes into
// the temp fixture root at run time. No fake size headers or blank padding are
// produced here — every entry carries real deterministic text content with a
// trailing end marker so tests can prove the full payload arrived.
import zlib from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const KIB = 1024;
export const MIB = 1024 * 1024;

/** Deterministic PRNG (mulberry32) so every run produces identical real bytes. */
export function prng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build a real stored ZIP (no compression) so the container size tracks the
 * real payload. Entries are regular Unix files with a fixed 1980-01-01 mtime.
 */
export function buildStoredZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = (1 << 5) | 1;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const sum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBytes, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x031e, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(dosTime, 12);
    entry.writeUInt16LE(dosDate, 14);
    entry.writeUInt32LE(sum, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt16LE(0, 30);
    entry.writeUInt16LE(0, 32);
    entry.writeUInt16LE(0, 34);
    entry.writeUInt16LE(0, 36);
    entry.writeUInt32LE(0o100644 * 0x10000, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([entry, nameBytes]));
    offset += 30 + nameBytes.length + data.length;
  }
  const centralBytes = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBytes, eocd]);
}

function tarHeader(name, size) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return header;
}

/**
 * Build a real tar.gz with a hand-written ustar header per regular-file entry
 * and gzip compression from Node's zlib (no system tar/7z dependency).
 */
export function buildTarGz(entries) {
  const parts = [];
  for (const { name, data } of entries) {
    parts.push(tarHeader(name, data.length), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad > 0) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts), { level: 6 });
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Deterministic high-entropy text: one real line per row (`row-000001 <96
 * random base64 chars>`). It stays text (readable, line numbered, chunkable)
 * while deflate/gzip can only shrink it modestly, which keeps real archive
 * container sizes several megabytes instead of collapsing to a few KB.
 */
export function highEntropyText({ lines, lineBytes = 96, seed = 1, prefix = 'row', endMarker }) {
  const rand = prng(seed);
  const rows = new Array(lines);
  for (let i = 0; i < lines; i += 1) {
    let chars = '';
    for (let c = 0; c < lineBytes; c += 1) chars += BASE64[Math.floor(rand() * 64)];
    rows[i] = `${prefix}-${String(i + 1).padStart(6, '0')} ${chars}`;
  }
  if (endMarker) rows.push(`END ${endMarker}`);
  return Buffer.from(rows.join('\n'), 'utf8');
}

/** Build real high-entropy text of roughly `targetBytes` bytes (end marker included). */
export function highEntropyTextOfSize({ targetBytes, lineBytes = 96, seed = 1, prefix = 'row', endMarker }) {
  const perLine = Buffer.byteLength(`${prefix}-000000 `) + lineBytes + 1;
  const lines = Math.max(1, Math.round(targetBytes / perLine));
  return highEntropyText({ lines, lineBytes, seed, prefix, endMarker });
}

const WORDS = [
  '归档', '条目', '预览', '预算', '解压', '缓存', '分块', '路径', '下载', '目录',
  '源码', '校验', '限制', '嵌套', '编码', '内容', '渲染', '安全', '边界', '文件',
  '压缩包', '大小', '行号', '高亮', '搜索', '导航', '会话', '密码', '链接', '标记',
  '片段', '版本', '格式', '终端', '窗口', '页面', '说明', '示例', '状态', '结果',
  '记录', '检查', '展示', '复用', '跳过', '保留', '确认', '读取', '写入', '完成',
];
const VERBS = ['保持', '记录', '检查', '展示', '复用', '跳过', '保留', '确认', '读取', '写入'];
const CONNECTORS = ['并且', '同时', '随后', '最后', '然后', '因此', '此外', '其中'];

function pick(rand, items) {
  return items[Math.floor(rand() * items.length)];
}

/** Real-looking non-empty prose (deterministic), ~`words` Chinese words. */
function prose(rand, words) {
  const out = [];
  for (let i = 0; i < words; i += 1) {
    out.push(pick(rand, WORDS));
    if ((i + 1) % 23 === 0) out.push('。');
    else if ((i + 1) % 9 === 0) out.push('，');
    else if ((i + 1) % 7 === 0) out.push(pick(rand, VERBS));
    else if ((i + 1) % 11 === 0) out.push(pick(rand, CONNECTORS));
  }
  return `${out.join('')}。`;
}

/** Real ~300 KB Markdown document with headings, 500+ list lines and an end marker. */
export function makeRealMarkdown({ lines = 600, seed = 11, endMarker = 'LARGE_MD_END_MARKER' } = {}) {
  const rand = prng(seed);
  const out = ['# 归档大条目预览样例', ''];
  let section = 0;
  let item = 0;
  for (let n = 3; n <= lines; n += 1) {
    if ((n - 3) % 40 === 0) {
      section += 1;
      out.push(`## 第 ${section} 节 · 归档条目与预算记录`, '');
    } else {
      item += 1;
      out.push(`- 第 ${item} 条：${prose(rand, 72)}`);
    }
  }
  out.push('', endMarker);
  return Buffer.from(out.join('\n'), 'utf8');
}

/** Real >300 KB plain text with >500 lines and an end marker. */
export function makeRealText({ lines = 600, seed = 23, endMarker = 'LARGE_TXT_END_MARKER' } = {}) {
  const rand = prng(seed);
  const out = [];
  for (let n = 1; n <= lines; n += 1) {
    out.push(`第 ${String(n).padStart(4, '0')} 行：${prose(rand, 80)}`);
  }
  out.push(endMarker);
  return Buffer.from(out.join('\n'), 'utf8');
}

/** Write `{ relativePath: Buffer }` files under a temp root, creating parents. */
export async function writeFixtureFiles(root, files) {
  for (const [rel, data] of Object.entries(files)) {
    const target = join(root, rel);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
}
