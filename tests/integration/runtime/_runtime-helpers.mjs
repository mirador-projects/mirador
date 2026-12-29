// Shared process/config helpers for the runtime integration scenarios.
// Files starting with `_` are skipped by the feature runner and feature-map
// discovery; they are imported by the runtime modules only.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import net from 'node:net';
import https from 'node:https';
import { sleep } from '../../support/harness.mjs';

export { sleep };

export function parseTomlValue(raw) {
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+$/.test(raw)) return Number(raw);
  return raw;
}

/** Parse top-level `key = value` pairs; nested tables are skipped. */
export function parseTomlFlat(text) {
  const out = {};
  let section = '';
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const table = /^\[(.+)\]$/.exec(line);
    if (table) {
      section = table[1];
      continue;
    }
    if (section) continue;
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out[match[1]] = parseTomlValue(match[2].trim());
  }
  return out;
}

export function runCli(binary, args, env = {}) {
  return spawnSync(binary, args, {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 20000,
  });
}

export function spawnCli(binary, args, { configDir, cwd, env = {} } = {}) {
  const child = spawn(binary, args, {
    cwd,
    env: {
      ...process.env,
      ...(configDir ? { MIRADOR_CONFIG_DIR: configDir } : {}),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  return {
    child,
    out: () => stdout,
    err: () => stderr,
    log: () => `${stdout}${stderr}`,
  };
}

export async function stopChild(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try { child.kill(signal); } catch { /* already gone */ }
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    child.once('exit', finish);
    setTimeout(finish, 2500);
  });
}

export async function waitFor(probe, { timeout = 8000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  if (lastError) throw lastError;
  return null;
}

/** Parse ordered roots from either `[roots]` (settings) or `[[roots]]` (runtime records). */
export function parseRootBlocks(text) {
  const roots = [];
  let mode = null;
  let current = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^\[\[roots\]\]$/.test(line)) {
      mode = 'array';
      current = {};
      roots.push(current);
      continue;
    }
    const table = /^\[([^\[\]]+)\]$/.exec(line);
    if (table) {
      mode = table[1] === 'roots' ? 'map' : null;
      current = null;
      continue;
    }
    if (mode === 'array' && current) {
      const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
      if (match) current[match[1]] = parseTomlValue(match[2].trim());
    } else if (mode === 'map') {
      const match = /^(.*?)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      let name = match[1].trim();
      if (name.startsWith('"') && name.endsWith('"')) {
        try { name = JSON.parse(name); } catch { name = name.slice(1, -1); }
      } else if (name.startsWith("'") && name.endsWith("'")) {
        name = name.slice(1, -1);
      }
      roots.push({ name, path: parseTomlValue(match[2].trim()) });
    }
  }
  return roots;
}

export async function readRecords(configDir) {
  let names = [];
  try {
    names = (await readdir(join(configDir, 'run'))).filter(
      (name) => name.endsWith('.toml') && !name.endsWith('.link.toml') && !name.endsWith('.restart.toml'),
    );
  } catch {
    return [];
  }
  const records = [];
  for (const name of names) {
    try {
      const text = await readFile(join(configDir, 'run', name), 'utf8');
      const record = parseTomlFlat(text);
      if (record.code) {
        const roots = parseRootBlocks(text);
        record.roots = roots;
        record.root = roots.length === 1 ? roots[0].path : null;
        record.__file = name;
        record.__text = text;
        records.push(record);
      }
    } catch { /* raced with cleanup */ }
  }
  return records;
}

export async function readRecord(configDir, code) {
  try {
    const text = await readFile(join(configDir, 'run', `${code}.toml`), 'utf8');
    const record = parseTomlFlat(text);
    const roots = parseRootBlocks(text);
    record.roots = roots;
    record.root = roots.length === 1 ? roots[0].path : null;
    record.__text = text;
    return record;
  } catch {
    return null;
  }
}

export async function readSettings(configDir, unit) {
  const path = join(configDir, 'instances', unit, 'settings.toml');
  const text = await readFile(path, 'utf8');
  return { path, text, fields: parseTomlFlat(text), roots: parseRootBlocks(text) };
}

/** First stored root path (the single root of `--root` profiles, or row one). */
export function firstRoot(settings) {
  return settings?.roots?.[0]?.path;
}

export async function waitForRecord(configDir, pid, timeout = 10000) {
  return waitFor(async () => {
    const records = await readRecords(configDir);
    return records.find((record) => record.pid === pid) || null;
  }, { timeout });
}

export async function startRun(binary, args, { configDir, cwd, env = {} } = {}) {
  const proc = spawnCli(binary, args, { configDir, cwd, env });
  const record = await waitForRecord(configDir, proc.child.pid, 10000);
  if (!record) {
    await stopChild(proc.child);
    throw new Error(`run did not write a runtime record for pid ${proc.child.pid}: ${proc.log()}`);
  }
  return { ...proc, record };
}

export async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

export async function canBindPort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

export async function occupyPort(port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

export function closeServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

/** Pick a free main port whose `port + 1` can also be bound. */
export async function freeMainWithNext() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const port = await freePort();
    if (port >= 65534) continue;
    if (await canBindPort(port) && await canBindPort(port + 1)) return port;
  }
  throw new Error('could not find a free main port with a free next port');
}

export function httpsRequest(url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve) => {
    const target = new URL(url);
    const request = https.request(
      {
        host: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
        rejectUnauthorized: false,
        servername: 'localhost',
      },
      (response) => {
        let body = '';
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => resolve({
          status: response.statusCode,
          headers: response.headers,
          body,
        }));
      },
    );
    request.on('error', (error) => resolve({ status: `ERR:${error.code || error.message}`, headers: {}, body: '' }));
    request.setTimeout(4000, () => {
      request.destroy();
      resolve({ status: 'ERR:TIMEOUT', headers: {}, body: '' });
    });
    request.end();
  });
}

export async function statusOnly(url, options = {}) {
  try {
    const response = await fetch(url, { ...options, redirect: 'manual' });
    await response.text();
    return response.status;
  } catch (error) {
    return `ERR:${error.cause?.code || error.message}`;
  }
}

export async function waitForStatus(url, predicate, { timeout = 8000 } = {}) {
  return waitFor(async () => {
    const status = await statusOnly(url);
    return predicate(status) ? status : null;
  }, { timeout });
}

export { existsSync, realpath, stat, writeFile, readdir, readFile, join };

/** Spawn a Python process that holds an exclusive flock on `path`. */
export async function holdFlock(path) {
  const proc = spawn(
    'python3',
    ['-c', `import fcntl,time,sys\nf=open(sys.argv[1],'r+')\nfcntl.flock(f, fcntl.LOCK_EX|fcntl.LOCK_NB)\nprint('locked', flush=True)\ntime.sleep(30)\n`, path],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  await new Promise((resolve, reject) => {
    let output = '';
    let error = '';
    const timer = setTimeout(() => reject(new Error(`flock holder did not start: ${output}${error}`)), 4000);
    proc.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.includes('locked')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', (chunk) => { error += chunk.toString(); });
    proc.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(`flock holder exited early: ${output}${error}`));
    });
  });
  return proc;
}

export async function releaseFlock(proc) {
  if (!proc || proc.exitCode !== null) return;
  try { proc.kill('SIGTERM'); } catch { /* gone */ }
  await new Promise((resolve) => {
    proc.once('exit', resolve);
    setTimeout(resolve, 1000);
  });
}

export function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Recursively find a file whose path ends with `suffix` under `dir`. */
export async function findFileRecursive(dir, suffix, { timeout = 8000 } = {}) {
  return waitFor(async () => {
    const stack = [dir];
    while (stack.length) {
      const current = stack.pop();
      let entries;
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (full.endsWith(suffix)) return full;
      }
    }
    return null;
  }, { timeout, interval: 60 });
}
