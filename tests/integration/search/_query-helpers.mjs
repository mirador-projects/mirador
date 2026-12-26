// Shared helpers for the SCH-01..SCH-05 search integration scenarios.
// Files starting with `_` are ignored by the feature runner and feature-map gate.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fetchText } from '../../support/harness.mjs';

export { fetchText };

export function decodeHtml(text) {
  return String(text)
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export function attrs(text) {
  const out = {};
  for (const match of String(text).matchAll(/([a-zA-Z0-9_:-]+)="([^"]*)"/g)) {
    out[match[1]] = decodeHtml(match[2]);
  }
  return out;
}

function firstMatch(re, text) {
  return re.exec(text);
}

function textOf(re, text) {
  const match = re.exec(text);
  return match ? decodeHtml(match[1]) : '';
}

/** Structured view of a server-rendered search page. */
export function parseSearch(html) {
  const metaOpen = firstMatch(/<div class="page-meta"([^>]*)>/, html);
  const meta = metaOpen
    ? {
        exact: /data-search-exact="(\d)"/.exec(metaOpen[1])?.[1] ?? null,
        labels: [...html.matchAll(/<span class="badge-label">([^<]*)<\/span>/g)].map((match) => decodeHtml(match[1])),
      }
    : null;
  const body = firstMatch(/<div class="page-body"([^>]*)>/, html)?.[1] ?? '';

  const groups = [];
  for (const match of html.matchAll(/<section class="result-group"([^>]*)>([\s\S]*?)<\/section>/g)) {
    const groupAttrs = attrs(match[1]);
    const section = match[2];
    const head = /<a class="result-head"([^>]*)>([\s\S]*?)<\/a>/.exec(section);
    const headAttrs = attrs(head?.[1] || '');
    const headBody = head?.[2] || '';
    const hits = [];
    for (const hitMatch of section.matchAll(/<a class="hit"([^>]*)>([\s\S]*?)<\/a>/g)) {
      const hitAttrs = attrs(hitMatch[1]);
      const hitBody = hitMatch[2];
      hits.push({
        href: hitAttrs.href || '',
        line: Number(/<span>第 (\d+) 行<\/span>/.exec(hitBody)?.[1] || 0),
        snippet: decodeHtml(/<p class="hit-snippet">([\s\S]*?)<\/p>/.exec(hitBody)?.[1] || ''),
        aria: hitAttrs['aria-label'] || '',
        scene: hitAttrs['data-loading-scene'] ?? null,
        attrs: hitAttrs,
      });
    }
    groups.push({
      kind: groupAttrs['data-kind'] || '',
      match: groupAttrs['data-match'] || '',
      hitsCount: Number(groupAttrs['data-hits'] || 0),
      truncated: groupAttrs['data-truncated'] === '1',
      href: headAttrs.href || '',
      scene: headAttrs['data-loading-scene'] ?? null,
      returnDir: headAttrs['data-return-dir'] ?? null,
      returnFile: headAttrs['data-return-file'] ?? null,
      aria: headAttrs['aria-label'] || '',
      dir: textOf(/<span class="result-dir">([\s\S]*?)<\/span>/, headBody),
      name: textOf(/<span class="result-name">([\s\S]*?)<\/span>/, headBody),
      count: textOf(/<span class="badge">([\s\S]*?)<\/span>/, headBody),
      hits,
      raw: match[0],
      groupAttrs,
    });
  }

  const moreWrap = /<div class="search-more-wrap"([^>]*)>([\s\S]*?)<\/div>/.exec(html);
  let more = null;
  if (moreWrap) {
    const anchor = /<a class="action search-more"([^>]*)>/.exec(moreWrap[2]);
    more = {
      attrs: attrs(moreWrap[1]),
      href: attrs(anchor?.[1] || '').href || '',
      note: decodeHtml(/<p class="search-note">([\s\S]*?)<\/p>/.exec(moreWrap[2])?.[1] || ''),
      raw: moreWrap[0],
    };
  }

  const emptyMatch = /<div class="empty-state">[\s\S]*?<div>([\s\S]*?)<\/div>/.exec(html);
  return {
    meta,
    body: attrs(body),
    groups,
    names: groups.map((group) => `${group.dir}${group.name}`),
    more,
    empty: emptyMatch ? decodeHtml(emptyMatch[1]) : '',
    html,
  };
}

/** Parse the page-head search form (`.search-page-form`). */
export function pageForm(html) {
  const form = /<form class="search-page-form"[\s\S]*?<\/form>/.exec(html)?.[0] || '';
  const input = (name) => {
    const tag = [...form.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]).find((item) => attrs(item).name === name);
    return tag ? attrs(tag) : null;
  };
  return {
    html: form,
    marker: input('__mirador')?.value ?? null,
    dir: input('dir')?.value ?? null,
    q: input('q')?.value ?? null,
    placeholder: input('q')?.placeholder ?? null,
    ariaLabel: input('q')?.['aria-label'] ?? null,
  };
}

/** Parse the topbar popover search form (`#search-form`). */
export function topbarForm(html) {
  const form = /<form class="search-form" id="search-form"[\s\S]*?<\/form>/.exec(html)?.[0] || '';
  const input = (name) => {
    const tag = [...form.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]).find((item) => attrs(item).name === name);
    return tag ? attrs(tag) : null;
  };
  const open = /<a class="icon-btn search-open"[^>]*>/.exec(html)?.[0] || '';
  return {
    html: form,
    marker: input('__mirador')?.value ?? null,
    dir: input('dir')?.value ?? null,
    q: input('q')?.value ?? null,
    placeholder: input('q')?.placeholder ?? null,
    openHref: open ? attrs(open).href : null,
    openScene: open ? attrs(open)['data-loading-scene'] ?? null : null,
  };
}

/** Fetch a search URL and return the parsed result plus raw response facts. */
export async function search(server, { q, dir, cursor, raw } = {}) {
  const params = new URLSearchParams();
  params.set('__mirador', 'search');
  if (q !== undefined) params.set('q', q);
  if (dir !== undefined) params.set('dir', dir);
  if (cursor !== undefined) params.set('cursor', String(cursor));
  const url = `${server.url}/search?${params.toString()}`;
  const response = await fetchText(url, raw ? { redirect: 'manual' } : {});
  return { ...parseSearch(response.text), status: response.status, headers: response.headers, url, text: response.text };
}

export function hrefQuery(href) {
  const query = href.includes('?') ? href.slice(href.indexOf('?') + 1) : '';
  return Object.fromEntries(new URLSearchParams(query).entries());
}

/** Write a tree of UTF-8/Buffer files under `root`. */
export async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content);
  }
}

export async function makeTempRoot(label, files = {}) {
  const dir = await mkdtemp(join(tmpdir(), `mirador-${label}-`));
  const root = join(dir, 'root');
  await mkdir(root, { recursive: true });
  await writeFiles(root, files);
  return { root, dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let k = 0; k < 8; k += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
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

/** Write a small stored ZIP archive (no external tools needed). */
export async function writeZip(path, entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, Buffer.concat([...localParts, ...centralParts, end]));
}
