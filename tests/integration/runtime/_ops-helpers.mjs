// Shared helpers for RUN-07..RUN-09 settings-process scenarios.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSettingsLinkJson } from '../../support/runtime-contract.mjs';
import {
  existsSync,
  httpsRequest,
  parseTomlFlat,
  readRecord,
  readRecords,
  realpath,
  runCli,
  sleep,
  statusOnly,
  stopChild,
  waitFor,
} from './_runtime-helpers.mjs';

export {
  existsSync,
  httpsRequest,
  join,
  parseTomlFlat,
  readFile,
  readRecord,
  readRecords,
  realpath,
  runCli,
  sleep,
  statusOnly,
  stopChild,
  waitFor,
};

export function sha256Hex(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function parseLinkOutput(stdout) {
  const parsed = parseSettingsLinkJson(stdout, { command: 'mirador settings-link --json' });
  return {
    link: parsed.link,
    origin: parsed.origin,
    expiresUnix: parsed.expiresUnix,
    expiresLabel: parsed.expiresLabel,
  };
}

export function cleanUrl(origin) {
  return `${origin}/settings?__mirador=settings`;
}

export async function openLink(link, { headers = {} } = {}) {
  try {
    const response = await fetch(link, { redirect: 'manual', headers });
    const setCookie = response.headers.get('set-cookie') || '';
    return {
      status: response.status,
      location: response.headers.get('location'),
      setCookie,
      cookie: setCookie.split(';')[0],
      headers: response.headers,
      text: await response.text(),
    };
  } catch (error) {
    return {
      status: `ERR:${error.cause?.code || error.message}`,
      location: null,
      setCookie: '',
      cookie: '',
      headers: new Headers(),
      text: '',
    };
  }
}

export async function settingsPage(origin, cookie, { headers = {} } = {}) {
  try {
    const response = await fetch(cleanUrl(origin), {
      headers: {
        accept: 'text/html',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
    });
    return { status: response.status, text: await response.text(), headers: response.headers };
  } catch (error) {
    return { status: `ERR:${error.cause?.code || error.message}`, text: '', headers: new Headers() };
  }
}

export async function settingsPing(origin, cookie) {
  try {
    const response = await fetch(`${cleanUrl(origin)}&ping=1`, {
      headers: cookie ? { cookie } : {},
    });
    return { status: response.status, text: await response.text() };
  } catch (error) {
    return { status: `ERR:${error.cause?.code || error.message}`, text: '' };
  }
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? '';
}

/** Mimic a plain HTML form submit from the rendered settings page. */
export function formSubmission(html, overrides = {}) {
  const clean = String(html)
    .replace(/<template[\s\S]*?<\/template>/gi, '')
    .replace(/<dialog[\s\S]*?<\/dialog>/gi, '');
  const values = {};
  for (const match of clean.matchAll(/<(input|select)\b[^>]*>/gi)) {
    const tag = match[0];
    const tagName = match[1].toLowerCase();
    const name = attr(tag, 'name');
    if (!name || Object.hasOwn(values, name)) continue;
    if (tagName === 'select') {
      const start = match.index + tag.length;
      const end = clean.indexOf('</select>', start);
      const inner = clean.slice(start, end < 0 ? clean.length : end);
      const selected = /<option\b[^>]*\bselected\b[^>]*>/i.exec(inner);
      const option = selected || /<option\b[^>]*>/i.exec(inner);
      values[name] = option ? (attr(option[0], 'value') ?? '') : '';
      continue;
    }
    const type = (attr(tag, 'type') || 'text').toLowerCase();
    if (['file', 'submit', 'button', 'reset', 'image'].includes(type)) continue;
    if (type === 'checkbox' || type === 'radio') {
      if (/\bchecked\b/i.test(tag)) values[name] = attr(tag, 'value') || 'on';
      continue;
    }
    values[name] = attr(tag, 'value') ?? '';
  }
  return { ...values, ...overrides };
}

export function fieldValue(html, name) {
  const match = new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html);
  return match ? match[1] : '';
}

export function selectedValue(html, name) {
  const match = new RegExp(
    `<select[^>]*name="${name}"[^>]*>[\\s\\S]*?<option value="([^"]*)" selected>`,
  ).exec(html);
  return match ? match[1] : '';
}

export async function postSettings(origin, cookie, html, overrides = {}) {
  const values = formSubmission(html, overrides);
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null) form.append(key, String(value));
  }
  const response = await fetch(cleanUrl(origin), {
    method: 'POST',
    headers: { cookie },
    body: form,
    redirect: 'manual',
  });
  return {
    status: response.status,
    location: response.headers.get('location'),
    text: await response.text(),
    headers: response.headers,
  };
}

export async function readLinkFile(path) {
  const text = await readFile(path, 'utf8');
  return { text, fields: parseTomlFlat(text) };
}

export function linkFileForUnit(configDir, unit) {
  return join(configDir, 'instances', unit, 'settings-link.toml');
}

export function globalLinkFile(configDir) {
  return join(configDir, 'global-settings', 'settings-link.toml');
}

export async function readUnitRecord(configDir, unit) {
  const records = await readRecords(configDir);
  return records.find((record) => record.profile === unit) || null;
}

export async function waitForUnitRecord(configDir, unit, { timeout = 10000 } = {}) {
  return waitFor(async () => readUnitRecord(configDir, unit), { timeout });
}

export async function waitForCodeChange(configDir, unit, oldCode, { timeout = 12000 } = {}) {
  return waitFor(async () => {
    const record = await readUnitRecord(configDir, unit);
    if (record && record.code !== oldCode) return record;
    return null;
  }, { timeout, interval: 80 });
}
