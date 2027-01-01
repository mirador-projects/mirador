// Dataset generator for tests/perf-limits.mjs (connection/concurrency load test).
//
// Generates a real, self-contained dataset under <data-dir>/root: Markdown,
// source, text, a searchable corpus, real PNG images, a 1,000-entry directory,
// offline-export docs with linked images, direct-download blobs, 16 medium ZIP
// archives (~22 MB, 800 entries each), 51 smaller sweep/overload ZIP archives
// (400 entries each), a same-archive ZIP and a nested ZIP. Nothing is faked:
// ZIPs are deflated with CRC32, PNGs carry real zlib-compressed scanlines.
//
// The script is also run inside the Docker image to build test data on a Docker
// volume (never mounting the host checkout). No production code imports it.

import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import zlib from "node:zlib";

export const DATASET = {
  rootName: "perf",
  docs: { dirs: 6, perDir: 20, bytes: 3200 },
  src: { dirs: 6, perDir: 15, bytes: 5200 },
  text: { files: 40, bytes: 4200 },
  corpus: { bigFiles: 12, bigBytes: 1024 * 1024, smallDirs: 8, smallPerDir: 10, smallBytes: 100 * 1024 },
  images: { bigCount: 6, bigW: 1280, bigH: 720, smallCount: 12, smallW: 640, smallH: 360 },
  package: { files: 16, bytes: 384 * 1024 },
  bigDir: { files: 980, dirs: 20, fileBytes: 300 },
  offline: { docs: 6, assets: 6, assetW: 800, assetH: 500 },
  downloads: { files: 5, bytes: 4 * 1024 * 1024 },
  medium: { entries: 800, entryBytes: 84 * 1024, mix: 0.15 },
  small: { entries: 400, entryBytes: 48 * 1024, mix: 0.2 },
  poolCount: 16,
  sweepCount: 31, // 1 + 2 + 4 + 8 + 16 distinct first extractions
  overloadMainCount: 10,
  overloadLimitsCount: 10,
  cacheHoldFraction: 0.75, // tuned cache keeps ~12 of the 16 pool archives
  recentFirstExclude: 12,
  cachedRecentCandidates: 3,
};

const WORDS = (
  "alpha beta gamma delta epsilon zeta theta lambda mirador preview offline archive document render server client " +
  "browser stream search token need endpoint request response latency throughput memory cache directory navigation " +
  "highlight markdown source encode decode extract package export download worker channel timeout queue limit " +
  "connection header body status retry buffer chunk page image media table widget shell theme palette route folder"
).split(" ");

function makeRng(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function makeText(rng, bytes, { heading = null, code = false, marker = null } = {}) {
  const parts = [];
  let length = 0;
  if (heading) {
    const text = heading + "\n\n";
    parts.push(text);
    length += text.length;
  }
  if (code) {
    const block =
      "```rust\nfn demo() -> usize {\n    let mut total = 0usize;\n    for i in 0..32 { total += i; }\n    total\n}\n```\n\n";
    parts.push(block);
    length += block.length;
  }
  const markerAt = Math.floor(bytes * 0.5);
  let marked = null;
  while (length < bytes) {
    if (marker && marked === null && length >= markerAt) {
      const line = marker + "\n";
      parts.push(line);
      length += line.length;
      marked = true;
      continue;
    }
    const words = [];
    const count = 8 + Math.floor(rng() * 10);
    for (let i = 0; i < count; i++) words.push(WORDS[Math.floor(rng() * WORDS.length)]);
    const line = words.join(" ") + ".\n";
    parts.push(line);
    length += line.length;
  }
  return Buffer.from(parts.join(""), "utf8").subarray(0, bytes);
}

function makeArchiveEntry(rng, bytes, mix, header) {
  const parts = [header];
  let length = Buffer.byteLength(header);
  const hex = "0123456789abcdef";
  while (length < bytes) {
    let line;
    if (rng() < mix) {
      let raw = "";
      for (let i = 0; i < 56; i++) raw += hex[Math.floor(rng() * 16)];
      line = raw + "\n";
    } else {
      const words = [];
      const count = 8 + Math.floor(rng() * 8);
      for (let i = 0; i < count; i++) words.push(WORDS[Math.floor(rng() * WORDS.length)]);
      line = words.join(" ") + "\n";
    }
    parts.push(line);
    length += line.length;
  }
  return Buffer.from(parts.join(""), "utf8").subarray(0, bytes);
}

const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function zipBuffer(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const comp = zlib.deflateRawSync(data, { level: 1 });
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(DOS_TIME, 10);
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(comp.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, nameBuf, comp);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(0x031e, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(DOS_TIME, 12);
    dir.writeUInt16LE(DOS_DATE, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(comp.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);
    offset += header.length + nameBuf.length + comp.length;
  }
  const directory = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...local, directory, eocd]);
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type, payload) {
  const typeBuf = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBuf, payload]);
  const out = Buffer.alloc(12 + payload.length);
  out.writeUInt32BE(payload.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + payload.length);
  return out;
}

function makePng(width, height, seed, noise) {
  const rng = makeRng(seed);
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3;
      if (rng() < noise) {
        raw[i] = Math.floor(rng() * 256);
        raw[i + 1] = Math.floor(rng() * 256);
        raw[i + 2] = Math.floor(rng() * 256);
      } else {
        raw[i] = Math.floor((x * 255) / width);
        raw[i + 1] = Math.floor((y * 255) / height);
        raw[i + 2] = Math.floor(((x + y) * 255) / (width + height));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = zlib.deflateSync(raw, { level: 1 });
  return Buffer.concat([PNG_SIG, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

function archiveEntries(seed, entryCount, entryBytes, mix, label) {
  const rng = makeRng(seed);
  const docs = Math.floor(entryCount / 2);
  const src = Math.floor(entryCount / 4);
  const text = Math.max(0, entryCount - docs - src - 1);
  const entries = [];
  const pad = (n) => String(n).padStart(3, "0");
  for (let i = 0; i < docs; i++) {
    const name = "docs/doc-" + pad(i) + ".md";
    entries.push({ name, data: makeArchiveEntry(rng, entryBytes, mix, "# " + name + "\n\nlabel: " + label + "\n\n") });
  }
  for (let i = 0; i < src; i++) {
    const name = "src/mod-" + pad(i) + ".rs";
    entries.push({ name, data: makeArchiveEntry(rng, entryBytes, mix, "// " + name + "\n// label: " + label + "\n\n") });
  }
  for (let i = 0; i < text; i++) {
    const name = "text/t-" + pad(i) + ".txt";
    entries.push({ name, data: makeArchiveEntry(rng, entryBytes, mix, name + "\nlabel: " + label + "\n\n") });
  }
  entries.push({
    name: "README.md",
    data: makeArchiveEntry(rng, entryBytes, mix, "# " + label + "\n\narchive-marker: " + label + "\n\n"),
  });
  return entries;
}

async function nestedArchive() {
  const innerEntries = [
    { name: "deep/doc.md", data: makeArchiveEntry(makeRng(901), 8192, 0.1, "# nested inner doc\n\narchive-marker: nested-inner\n\n") },
    { name: "deep/data.txt", data: makeArchiveEntry(makeRng(902), 8192, 0.1, "nested inner data\n") },
  ];
  const inner = zipBuffer(innerEntries);
  const outer = zipBuffer([
    { name: "inner/inner.zip", data: inner },
    { name: "top.md", data: makeArchiveEntry(makeRng(903), 8192, 0.1, "# nested top\n\narchive-marker: nested-outer\n\n") },
    { name: "inner/readme.txt", data: makeArchiveEntry(makeRng(904), 8192, 0.1, "inner readme\narchive-marker: nested-outer\n") },
  ]);
  return { buffer: outer, inner };
}

export async function generateDataset(dataDir, { log = () => {} } = {}) {
  const root = join(dataDir, "root");
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  let fileCount = 0;
  let byteCount = 0;
  const write = async (rel, data) => {
    const path = join(root, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
    fileCount += 1;
    byteCount += data.length;
  };
  const rng = makeRng(20270101);

  // Markdown docs (with code fences so highlight assets are part of a page load).
  for (let d = 0; d < DATASET.docs.dirs; d++) {
    const dir = "docs/d" + String(d).padStart(2, "0");
    for (let i = 0; i < DATASET.docs.perDir; i++) {
      const rel = dir + "/doc-" + String(i).padStart(3, "0") + ".md";
      let body = makeText(rng, DATASET.docs.bytes, { heading: "# " + rel, code: true }).toString("utf8");
      if (i === 0 && d === 0) body += "\n\n[other doc](../d03/doc-012.md) · [photo](../images/img-000.png)\n";
      if (i === 1 && d > 0) body += "\n\nSee [next](" + dir.replace("d0", "d0") + "/doc-002.md).\n";
      await write(rel, Buffer.from(body, "utf8"));
    }
  }
  log("docs done");

  // Source and text files.
  for (let d = 0; d < DATASET.src.dirs; d++) {
    const dir = "src/s" + String(d).padStart(2, "0");
    for (let i = 0; i < DATASET.src.perDir; i++) {
      const rel = dir + "/mod-" + String(i).padStart(3, "0") + ".rs";
      await write(rel, makeText(rng, DATASET.src.bytes, { heading: "// " + rel }));
    }
  }
  for (let i = 0; i < DATASET.text.files; i++) {
    const rel = "text/t" + String(i).padStart(3, "0") + ".txt";
    await write(rel, makeText(rng, DATASET.text.bytes, { marker: i % 10 === 0 ? "needle-token text marker" : null }));
  }

  // Search corpus: 16 x 2 MiB + 80 x 150 KiB text files; every file contains the
  // content query and the small-file names contain the name query.
  for (let i = 0; i < DATASET.corpus.bigFiles; i++) {
    const rel = "corpus/big/big-" + String(i).padStart(3, "0") + ".txt";
    await write(rel, makeText(rng, DATASET.corpus.bigBytes, { marker: "needle-token corpus big " + i }));
  }
  for (let d = 0; d < DATASET.corpus.smallDirs; d++) {
    const dir = "corpus/s" + String(d).padStart(2, "0");
    for (let i = 0; i < DATASET.corpus.smallPerDir; i++) {
      const rel = dir + "/small-" + String(i).padStart(3, "0") + ".txt";
      await write(rel, makeText(rng, DATASET.corpus.smallBytes, { marker: "needle-token corpus small " + d + "-" + i }));
    }
  }
  log("corpus done");

  // Real PNG images (~20 MiB).
  for (let i = 0; i < DATASET.images.bigCount; i++) {
    await write(
      "images/img-" + String(i).padStart(3, "0") + ".png",
      makePng(DATASET.images.bigW, DATASET.images.bigH, 1000 + i, 0.45),
    );
  }
  for (let i = 0; i < DATASET.images.smallCount; i++) {
    await write(
      "images/img-" + String(100 + i).padStart(3, "0") + ".png",
      makePng(DATASET.images.smallW, DATASET.images.smallH, 2000 + i, 0.3),
    );
  }
  log("images done");

  // One 1,000-entry directory (980 files + 20 subdirectories).
  for (let i = 0; i < DATASET.bigDir.dirs; i++) {
    const dir = "big-dir/dir-" + String(i).padStart(2, "0");
    await write(dir + "/note.txt", Buffer.from("subdirectory " + i + "\nneedle-token big-dir note\n"));
  }
  for (let i = 0; i < DATASET.bigDir.files; i++) {
    const rel = "big-dir/item-" + String(i).padStart(4, "0") + ".txt";
    await write(rel, makeText(rng, DATASET.bigDir.fileBytes, { heading: null }));
  }
  log("big-dir done");

  // Offline export docs + linked local images.
  for (let i = 0; i < DATASET.offline.docs; i++) {
    const name = "offline-" + String(i).padStart(2, "0") + ".md";
    const next = i + 1 < DATASET.offline.docs ? "[next part](offline-" + String(i + 1).padStart(2, "0") + ".md)\n\n" : "";
    const body =
      "# " + name + "\n\n" +
      "Offline package benchmark document " + i + ". Reads the linked parts and local images.\n\n" +
      "![photo " + i + "](assets/photo-" + String(i).padStart(2, "0") + ".png)\n\n" +
      next +
      "```rust\nfn offline_" + i + "() -> &'static str { \"mirador-offline\" }\n```\n\n" +
      makeText(makeRng(3000 + i), 6000).toString("utf8");
    await write("offline/" + name, Buffer.from(body, "utf8"));
    await write(
      "offline/assets/photo-" + String(i).padStart(2, "0") + ".png",
      makePng(DATASET.offline.assetW, DATASET.offline.assetH, 4000 + i, 0.35),
    );
  }
  await write(
    "README.md",
    Buffer.from("# mirador perf limits dataset\n\nGenerated by tests/perf-limits.mjs.\n\n- [docs](docs/)\n- [corpus](corpus/)\n- [big directory](big-dir/)\n- [offline docs](offline/offline-00.md)\n"),
  );
  await write("index.md", Buffer.from("# Index\n\n[README](README.md) · [docs](docs/)\n\nneedle-token index line\n"));
  for (let i = 0; i < DATASET.downloads.files; i++) {
    await write("downloads/blob-" + String(i).padStart(2, "0") + ".bin", randomBytes(DATASET.downloads.bytes));
  }
  // Folder-package target: a realistic ~6 MiB directory (zip prepare ~0.3 s on 1C).
  for (let i = 0; i < DATASET.package.files; i++) {
    await write("package/data-" + String(i).padStart(3, "0") + ".txt", makeText(makeRng(6000 + i), DATASET.package.bytes));
  }
  await write("package/README.md", Buffer.from("# package folder\n\nFolder-package benchmark target (~6 MiB, 17 entries).\n"));
  const rootFiles = fileCount;
  const rootBytes = byteCount;
  log("base files done: " + rootFiles + " files, " + (rootBytes / 1024 / 1024).toFixed(1) + " MiB");

  const archives = { pool: [], sweep: [], overloadMain: [], overloadLimits: [], same: null, nested: null };
  const writeArchive = async (rel, seed, entryCount, entryBytes, mix, label) => {
    const list = archiveEntries(seed, entryCount, entryBytes, mix, label);
    const buffer = zipBuffer(list);
    await write(rel, buffer);
    return {
      rel,
      name: rel.split("/").pop(),
      bytes: buffer.length,
      entries: list.length,
      extractedBytes: list.reduce((sum, entry) => sum + entry.data.length, 0),
      marker: label,
    };
  };
  for (let i = 0; i < DATASET.poolCount; i++) {
    archives.pool.push(
      await writeArchive(
        "archives/a" + String(i + 1).padStart(2, "0") + ".zip",
        11000 + i,
        DATASET.medium.entries,
        DATASET.medium.entryBytes,
        DATASET.medium.mix,
        "a" + String(i + 1).padStart(2, "0"),
      ),
    );
  }
  log("pool archives done (16 x " + DATASET.medium.entries + " entries)");
  for (let i = 0; i < DATASET.sweepCount; i++) {
    archives.sweep.push(
      await writeArchive(
        "archives/s" + String(i + 1).padStart(2, "0") + ".zip",
        21000 + i,
        DATASET.small.entries,
        DATASET.small.entryBytes,
        DATASET.small.mix,
        "s" + String(i + 1).padStart(2, "0"),
      ),
    );
  }
  log("sweep archives done (31)");
  for (let i = 0; i < DATASET.overloadMainCount; i++) {
    archives.overloadMain.push(
      await writeArchive(
        "archives/o" + String(i + 1).padStart(2, "0") + ".zip",
        31000 + i,
        DATASET.small.entries,
        DATASET.small.entryBytes,
        DATASET.small.mix,
        "o" + String(i + 1).padStart(2, "0"),
      ),
    );
  }
  for (let i = 0; i < DATASET.overloadLimitsCount; i++) {
    archives.overloadLimits.push(
      await writeArchive(
        "archives/l" + String(i + 1).padStart(2, "0") + ".zip",
        41000 + i,
        DATASET.small.entries,
        DATASET.small.entryBytes,
        DATASET.small.mix,
        "l" + String(i + 1).padStart(2, "0"),
      ),
    );
  }
  archives.same = await writeArchive(
    "archives/same.zip",
    51000,
    DATASET.medium.entries,
    DATASET.medium.entryBytes,
    DATASET.medium.mix,
    "same",
  );
  const nested = await nestedArchive();
  await write("archives/nested.zip", nested.buffer);
  archives.nested = {
    rel: "archives/nested.zip",
    name: "nested.zip",
    bytes: nested.buffer.length,
    entries: 3,
    extractedBytes: 3 * 8192 + nested.inner.length,
    marker: "nested-outer",
    innerArchive: "archives/nested.zip/inner/inner.zip",
    innerEntry: "archives/nested.zip/inner/inner.zip/deep/doc.md",
    innerMarker: "nested-inner",
  };
  log("overload/same/nested archives done");

  const poolExtracted = archives.pool.reduce((sum, archive) => sum + archive.extractedBytes, 0);
  const mixedArchiveCacheBytes = Math.ceil(poolExtracted * DATASET.cacheHoldFraction);
  const allArchives = [
    ...archives.pool,
    ...archives.sweep,
    ...archives.overloadMain,
    ...archives.overloadLimits,
    archives.same,
    archives.nested,
  ];
  const archiveBytes = allArchives.reduce((sum, archive) => sum + archive.bytes, 0);
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    root: "root",
    dataset: DATASET,
    counts: {
      rootFiles,
      rootBytes,
      rootBytesExcludingArchives: rootBytes,
      archiveFiles: allArchives.length,
      archiveBytes,
      totalFiles: rootFiles + allArchives.length,
      totalBytes: rootBytes + archiveBytes,
    },
    mixedArchiveCacheBytes,
    pages: {
      root: "",
      readme: "README.md",
      doc: "docs/d00/doc-000.md",
      docAlt: "docs/d03/doc-012.md",
      source: "src/s00/mod-000.rs",
      text: "text/t000.txt",
      bigDir: "big-dir/",
      listDir: "docs/",
      image: "images/img-000.png",
    },
    search: { contentQuery: "needle-token", nameQuery: "small", scope: "content" },
    package: { folderDir: "package/", offlineDoc: "offline/offline-00.md" },
    download: { file: "downloads/blob-00.bin", archive: "archives/a01.zip" },
    archives,
  };
  await writeFile(join(dataDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  log(
    "dataset ready: " +
      manifest.counts.totalFiles +
      " files, " +
      (manifest.counts.totalBytes / 1024 / 1024).toFixed(1) +
      " MiB (base " +
      (rootBytes / 1024 / 1024).toFixed(1) +
      " MiB, archives " +
      (archiveBytes / 1024 / 1024).toFixed(1) +
      " MiB), mixedArchiveCacheBytes=" +
      mixedArchiveCacheBytes,
  );
  return manifest;
}
