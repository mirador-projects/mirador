// Raw HTTP, compression and zip helpers for tests/integration/encoding/detect.mjs.
//
// `fetch()` normalises headers, sends its own Accept and auto-decompresses, so
// the charset/attachment/compression matrices use a real socket and keep the
// wire bytes. Helpers are prefixed with `_` so the feature runner never treats
// this file as a scenario module.
import net from 'node:net';
import { gunzipSync, brotliDecompressSync, inflateRawSync } from 'node:zlib';

export function header(headers, name) {
  return headers[String(name).toLowerCase()];
}

function decodeChunked(buffer) {
  const chunks = [];
  let offset = 0;
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    const sizeText = buffer.subarray(offset, lineEnd).toString('latin1').split(';')[0].trim();
    const size = Number.parseInt(sizeText, 16);
    offset = lineEnd + 2;
    if (!Number.isFinite(size) || size <= 0) break;
    chunks.push(buffer.subarray(offset, offset + size));
    offset += size + 2;
  }
  return Buffer.concat(chunks);
}

export function parseRawResponse(raw) {
  const sep = raw.indexOf('\r\n\r\n');
  if (sep < 0) {
    return { status: 0, statusLine: '', headers: {}, body: raw, text: raw.toString('utf8') };
  }
  const head = raw.subarray(0, sep).toString('latin1').split('\r\n');
  const statusLine = head[0] || '';
  const status = Number(statusLine.split(' ')[1]) || 0;
  const headers = {};
  for (const line of head.slice(1)) {
    const index = line.indexOf(':');
    if (index <= 0) continue;
    const name = line.slice(0, index).toLowerCase();
    const value = line.slice(index + 1).trim();
    headers[name] = headers[name] ? `${headers[name]}, ${value}` : value;
  }
  let body = raw.subarray(sep + 4);
  if ((headers['transfer-encoding'] || '').toLowerCase().includes('chunked')) {
    body = decodeChunked(body);
  }
  return { status, statusLine, headers, body, text: body.toString('utf8') };
}

/** Send one HTTP/1.1 request over a real socket with exactly these headers. */
export function rawRequest(port, path, { method = 'GET', headers = {}, timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let data = Buffer.alloc(0);
    const socket = net.connect(port, '127.0.0.1');
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(parseRawResponse(data));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(`raw request timed out: ${path}`));
    }, timeoutMs);
    const lines = [`${method} ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`];
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined && value !== null) lines.push(`${key}: ${value}`);
    }
    lines.push('Connection: close');
    const payload = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
    socket.on('connect', () => socket.write(payload));
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
    });
    socket.on('end', finish);
    socket.on('close', finish);
    socket.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}

export const gunzip = (buffer) => gunzipSync(buffer);
export const brotli = (buffer) => brotliDecompressSync(buffer);

/**
 * Minimal ZIP reader (stored + deflate) for the offline package assertions.
 * Returns Map<name, Buffer>. The offline package contains a few hundred KB of
 * embedded assets, so shelling out to `unzip` is avoided.
 */
export function parseZip(buffer) {
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 22 - 65535); index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip end-of-central-directory not found');
  const total = buffer.readUInt16LE(eocd + 10);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  let cursor = directoryOffset;
  for (let entryIndex = 0; entryIndex < total; entryIndex += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`zip central directory entry ${entryIndex} is invalid`);
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8');
    cursor += 46 + nameLength + extraLength + commentLength;
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`unsupported zip compression method ${method} for ${name}`);
    entries.set(name, data);
  }
  return entries;
}
