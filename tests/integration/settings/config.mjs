// SET-01..SET-03: settings.toml persistence, the global settings save
// transaction (plugins + uploaded tools) and plugins.toml sharing.
//
// All scenarios run the real binary against temporary config directories and
// fixture copies. Dynamic inputs (corrupt files, stored settings, TLS certs,
// plugin tool uploads, locks and revisions) are generated under the runner's
// per-feature temp directory; nothing is written back into tests/fixtures.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSelfSignedCert,
  fetchText,
  freePort,
  newGlobalSettingsLink,
  openSettingsLink,
  readRuntimeRecords,
  sleep,
} from '../../support/harness.mjs';
import {
  globalSettingsStopPath,
  parseSettingsLinkJson,
  settingsProcessLockPath,
  settingsStopPath,
  settingsUnitKey,
} from '../../support/runtime-contract.mjs';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const MISSING_REVISION = 'missing';
const UNREADABLE_REVISION = 'unreadable';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** Shell formatter stub that also answers the save-time `--version` identity probe. */
const formatterProbeScript = (command, tag = '') =>
  `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${command} 1.0.0"; exit 0; fi\n${tag ? `# ${tag}\n` : ''}`;
const paddedFormatterScript = (command, minBytes, tag = '') => {
  let text = formatterProbeScript(command, tag);
  if (text.length < minBytes) {
    text += `#${'x'.repeat(Math.max(0, minBytes - text.length - 2))}\n`;
  }
  return Buffer.from(text);
};
const hashText = (text) => sha256(Buffer.from(text, 'utf8'));
const exists = (path) => existsSync(path);

async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function modeOf(path) {
  return (await stat(path)).mode & 0o777;
}

const hidden = (html, name) => (new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html) || [])[1] ?? '';
const csrfOf = (html) => (/name="csrf" value="([^"]+)"/.exec(html) || [])[1] || '';

/** Start a run unit and wait until its runtime record appears. */
async function spawnUnit({ binary, configDir, unitName, args = [], env = {}, wait = true, timeoutMs = 15000 }) {
  const child = spawn(binary, ['run', unitName, ...args], {
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  let exited = false;
  let exitCode = null;
  child.once('exit', (code) => { exited = true; exitCode = code; });
  let record = null;
  if (wait) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !exited) {
      try {
        const records = await readRuntimeRecords(configDir);
        record = records.find((item) => item.pid === child.pid) || null;
        if (record) break;
      } catch { /* still starting */ }
      await sleep(50);
    }
    if (!record) {
      if (!exited) child.kill();
      throw new Error(`run unit ${unitName} did not write a runtime record:\n${stderr}${stdout}`);
    }
  }
  const waitExit = async (limitMs = 8000) => {
    if (!exited) {
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(limitMs)]);
    }
    return { code: exitCode, stdout, stderr };
  };
  const stop = async () => {
    if (exited) return;
    child.kill();
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(1500)]);
  };
  return {
    child,
    record,
    origin: record?.main_origin || '',
    mainPort: record?.main_port,
    output: () => ({ stdout, stderr }),
    waitExit,
    stop,
  };
}

/** Open a global settings session and return page helpers. */
async function openGlobal(binary, configDir, env = {}) {
  const link = newGlobalSettingsLink({ binary, configDir, env });
  const opened = await openSettingsLink(link);
  const url = `${new URL(link).origin}/settings?__mirador=settings`;
  const page = {
    link,
    cookie: opened.cookie,
    url,
    async get() {
      return fetchText(url, { headers: { cookie: opened.cookie } });
    },
    async post(fields) {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined || value === null) continue;
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item instanceof Blob) form.append(key, item, 'upload');
          else form.append(key, item);
        }
      }
      return fetch(url, { method: 'POST', headers: { cookie: opened.cookie }, body: form, redirect: 'manual' });
    },
    async close() {
      const stopPath = globalSettingsStopPath(configDir);
      await writeFile(stopPath, '').catch(() => {});
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && existsSync(stopPath)) await sleep(40);
      await rm(stopPath, { force: true }).catch(() => {});
    },
  };
  return page;
}

/** Start a unit's on-demand settings process and open its session. */
async function openUnitSettings({ binary, configDir, unitName, runtimeCode, env = {} }) {
  const run = spawnSync(binary, ['settings-link', unitName, '--json'], {
    env: { ...process.env, MIRADOR_CONFIG_DIR: configDir, ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
  if (run.status !== 0) throw new Error(`settings-link ${unitName} failed: ${run.stderr || run.stdout}`);
  const link = parseSettingsLinkJson(run.stdout, { command: `mirador settings-link ${unitName} --json` }).link;
  const opened = await openSettingsLink(link);
  const stopPath = settingsStopPath(configDir, settingsUnitKey(unitName));
  return {
    origin: new URL(link).origin,
    cookie: opened.cookie,
    link,
    async close() {
      await writeFile(stopPath, '').catch(() => {});
      const lock = settingsProcessLockPath(configDir, settingsUnitKey(unitName));
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && existsSync(lock)) await sleep(40);
      await rm(stopPath, { force: true }).catch(() => {});
    },
  };
}

function revisionFields(html) {
  return {
    csrf: csrfOf(html),
    plugins_revision: hidden(html, 'plugins_revision'),
  };
}

export const features = [
  {
    id: 'SET-01',
    title: 'settings.toml 优先级、容错与原子保存',
    browser: false,
    async run(t, ctx) {
      const { binary } = ctx;
      const realRoot = await realpath(ctx.fixtureRoot);
      const tmp = await mkdtemp(join(tmpdir(), 'mirador-set01-'));
      const started = [];
      const track = (unit) => {
        started.push(unit);
        return unit;
      };
      try {
        // 1) MIRADOR_CONFIG_DIR symlink is canonicalized; nested dirs are created.
        const realConfig = join(tmp, 'real-config');
        await mkdir(realConfig, { recursive: true });
        const linkConfig = join(tmp, 'link-config');
        await symlink(realConfig, linkConfig);
        const symlinked = track(await spawnUnit({
          binary,
          configDir: linkConfig,
          unitName: 'set01-symlink',
          args: ['--root', ctx.fixtureRoot, '--port', String(await freePort())],
        }));
        const realConfigPath = await realpath(realConfig);
        t.eq(
          'config dir symlink is canonicalized for the run unit',
          symlinked.record.config_dir,
          join(realConfigPath, 'instances', 'set01-symlink'),
        );
        const symlinkSettings = join(realConfigPath, 'instances', 'set01-symlink', 'settings.toml');
        t.eq('run unit settings.toml is created under the canonical config dir', exists(symlinkSettings), true);
        t.eq('startup writeback creates settings.toml.lock', exists(`${symlinkSettings}.lock`), true);
        t.eq('startup writeback leaves no settings.toml.tmp', exists(`${symlinkSettings}.tmp`), false);
        await symlinked.stop();

        const deepConfig = join(tmp, 'nested', 'a', 'config');
        t.eq('nested config dir does not exist yet', exists(deepConfig), false);
        const created = track(await spawnUnit({
          binary,
          configDir: deepConfig,
          unitName: 'set01-create',
          args: ['--root', ctx.fixtureRoot, '--port', String(await freePort())],
        }));
        const deepReal = await realpath(deepConfig);
        t.eq(
          'prepare_config_dir creates a missing nested config directory and canonicalizes it',
          created.record.config_dir,
          join(deepReal, 'instances', 'set01-create'),
        );
        t.eq('created run unit has settings.toml', exists(join(deepReal, 'instances', 'set01-create', 'settings.toml')), true);
        await created.stop();

        // 2) Whitespace MIRADOR_CONFIG_DIR falls back to ProjectDirs under HOME.
        const home = join(tmp, 'home');
        await mkdir(home, { recursive: true });
        const homeChild = spawn(binary, ['run', 'set01-home', '--root', ctx.fixtureRoot, '--port', String(await freePort())], {
          env: {
            ...process.env,
            HOME: home,
            XDG_CONFIG_HOME: join(home, 'xdg'),
            MIRADOR_CONFIG_DIR: '   ',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let homeOut = '';
        let homeErr = '';
        homeChild.stdout.on('data', (chunk) => { homeOut += chunk.toString(); });
        homeChild.stderr.on('data', (chunk) => { homeErr += chunk.toString(); });
        let homeOrigin = '';
        let homeConfig = '';
        const homeDeadline = Date.now() + 12000;
        while (Date.now() < homeDeadline) {
          const configMatch = /^\s*config:\s+(.+)$/m.exec(homeOut);
          const listenMatch = /^\s*listen:\s+(\S+)/m.exec(homeOut);
          if (configMatch && listenMatch) {
            homeConfig = configMatch[1].trim();
            homeOrigin = listenMatch[1];
            break;
          }
          if (homeChild.exitCode !== null) break;
          await sleep(50);
        }
        t.eq('blank MIRADOR_CONFIG_DIR falls back to ProjectDirs and starts', homeOrigin.startsWith('http://127.0.0.1:'), true, homeErr || homeOut);
        const homeReal = await realpath(home);
        t.eq('ProjectDirs fallback lives under HOME', homeConfig.startsWith(homeReal), true, homeConfig);
        t.eq(
          'ProjectDirs fallback uses the mirador config leaf',
          homeConfig.endsWith(join('mirador', 'instances', 'set01-home')),
          true,
          homeConfig,
        );
        t.eq('ProjectDirs fallback writes settings.toml', exists(join(homeConfig, 'settings.toml')), true);
        if (homeChild.exitCode === null) {
          homeChild.kill();
          await Promise.race([new Promise((resolve) => homeChild.once('exit', resolve)), sleep(1500)]);
        }

        // 3) Stored values drive startup when no explicit flag is given; startup
        //    writeback produces the canonical shape and drops unknown keys/comments.
        const storedConfig = join(tmp, 'stored-config');
        const storedUnit = 'set01-stored';
        const instanceDir = join(storedConfig, 'instances', storedUnit);
        await mkdir(instanceDir, { recursive: true });
        const settingsFile = join(instanceDir, 'settings.toml');
        let storedPort;
        let stored;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          storedPort = await freePort();
          await writeFile(settingsFile, [
            'host = "127.0.0.1"',
            `port = ${storedPort}`,
            'html_port = 9101',
            'safe = true',
            'max_preview = "7K"',
            'archive_max_depth = 9',
            'max_connections = 33',
            'task_queue_limit = 0',
            'task_wait_timeout_secs = 0',
            'no_search = true',
            'search_scan_files = 999',
            'some_unknown = "ignored"',
            '# a comment that the canonical writeback does not keep',
            '',
            '[roots]',
            `default = ${JSON.stringify(realRoot)}`,
            '',
            '[plugins]',
            'format-prettier = false',
            '',
          ].join('\n'));
          try {
            stored = track(await spawnUnit({ binary, configDir: storedConfig, unitName: storedUnit, args: [] }));
            break;
          } catch (error) {
            if (!/端口 .*已被占用|Address already in use/.test(String(error?.message)) || attempt === 3) throw error;
            await sleep(100);
          }
        }
        t.eq('stored port is used when --port is absent', stored.mainPort, storedPort);
        t.eq('removed html_port key is ignored (no second origin)', 'html_port' in stored.record, false);
        t.eq('stored root is used when --root is absent', stored.record.roots?.[0]?.path, realRoot);
        t.eq('stored root is recorded under the default name', stored.record.roots?.[0]?.name, 'default');
        const written = await readText(settingsFile);
        t.eq('writeback keeps stored max_preview', written.includes('max_preview = "7K"'), true);
        t.eq('writeback keeps stored connection limits including zero queue and wait', written.includes('max_connections = 33') && written.includes('task_queue_limit = 0') && written.includes('task_wait_timeout_secs = 0'), true, written);
        t.eq('writeback drops removed safe/html_port/search keys and old keys are ignored', !written.includes('safe') && !written.includes('html_port') && !written.includes('no_search') && !written.includes('search_scan_files'), true, written);
        t.eq('out-of-range stored archive_max_depth falls back to the default', written.includes('archive_max_depth = 2') && !written.includes('archive_max_depth = 9'), true);
        t.eq('writeback keeps the stored plugin override', written.includes('[plugins]') && written.includes('format-prettier = false'), true);
        t.eq('writeback drops unknown keys and comments', !written.includes('some_unknown') && !written.includes('a comment'), true);
        t.eq('writeback stores the canonical root under [roots] default', written.includes('[roots]') && written.includes(`default = ${JSON.stringify(realRoot)}`), true);
        t.eq('writeback never writes the removed root key', written.includes('root = '), false);
        t.eq('writeback includes every canonical scalar field', ['host', 'port', 'max_preview', 'export_max_bytes', 'export_max_pages', 'export_max_depth', 'archive_max_bytes', 'archive_max_extracted_bytes', 'archive_max_entries', 'archive_max_entry_bytes', 'archive_cache_bytes', 'folder_zip_max_bytes', 'format_max_output_bytes', 'format_max_concurrency', 'max_connections', 'connection_read_timeout_secs', 'archive_extract_concurrency', 'search_concurrency', 'package_concurrency', 'task_queue_limit', 'task_wait_timeout_secs', 'archive_max_depth', 'verbose'].every((key) => written.includes(`${key} = `)), true);
        t.eq('writeback omits removed search fields', ['no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file'].every((key) => !written.includes(`${key} = `)), true);
        t.eq('writeback omits unset TLS fields', !written.includes('tls_cert') && !written.includes('tls_key'), true);
        const settingsMode = await modeOf(settingsFile);
        t.eq('settings.toml uses private permissions (0600)', settingsMode, 0o600, `mode=${settingsMode.toString(8)}`);
        t.eq('startup writeback leaves settings.toml.lock and removes temp', exists(`${settingsFile}.lock`) && !exists(`${settingsFile}.tmp`), true);
        await stored.stop();

        // 4) Explicit flags win, including --flag=value; booleans cannot be negated.
        const explicitPort = await freePort();
        const explicit = track(await spawnUnit({
          binary,
          configDir: storedConfig,
          unitName: storedUnit,
          args: [`--port=${explicitPort}`, '--max-preview', '5K', '--archive-max-depth=4'],
        }));
        t.eq('--port=value overrides the stored port', explicit.mainPort, explicitPort);
        const explicitWritten = await readText(settingsFile);
        t.eq('explicit --max-preview is written back', explicitWritten.includes('max_preview = "5K"'), true);
        t.eq('explicit --archive-max-depth=value is written back', explicitWritten.includes('archive_max_depth = 4'), true);
        t.eq('explicit port is written back', explicitWritten.includes(`port = ${explicitPort}`), true);
        t.eq('removed html_port/safe keys stay out of later writebacks', !explicitWritten.includes('html_port') && !explicitWritten.includes('safe'), true);
        await explicit.stop();

        // 6) Corrupt settings fail startup: the file is never silently replaced
        //    by defaults and is left byte-for-byte untouched.
        const corruptConfig = join(tmp, 'corrupt-config');
        const corruptDir = join(corruptConfig, 'instances', 'set01-corrupt');
        await mkdir(corruptDir, { recursive: true });
        const corruptFile = join(corruptDir, 'settings.toml');
        const corruptOriginal = 'host = "broken\nunknown = 1\n';
        await writeFile(corruptFile, corruptOriginal);
        const corrupt = await spawnUnit({
          binary,
          configDir: corruptConfig,
          unitName: 'set01-corrupt',
          args: ['--root', ctx.fixtureRoot, '--port', String(await freePort())],
          wait: false,
        });
        const corruptExit = await corrupt.waitExit();
        t.eq('corrupt settings.toml fails startup', corruptExit.code !== 0, true);
        t.includes('corrupt settings.toml reports a parse error', corruptExit.stderr, '运行单元配置无法解析：');
        t.includes('corrupt settings.toml asks for repair', corruptExit.stderr, '请修复该文件后重试');
        t.eq('corrupt settings.toml is left untouched', await readText(corruptFile), corruptOriginal);
        t.eq('corrupt settings.toml writes no backup during failed startup', exists(`${corruptFile}.bak`), false);

        // 6a) The removed single `root` key is rejected with a manual
        //     [roots] conversion hint instead of being read or ignored.
        const legacyConfig = join(tmp, 'legacy-config');
        const legacyDir = join(legacyConfig, 'instances', 'set01-legacy');
        await mkdir(legacyDir, { recursive: true });
        const legacyFile = join(legacyDir, 'settings.toml');
        const legacyOriginal = ['host = "127.0.0.1"', `port = ${await freePort()}`, `root = ${JSON.stringify(realRoot)}`, ''].join('\n');
        await writeFile(legacyFile, legacyOriginal);
        const legacy = await spawnUnit({
          binary,
          configDir: legacyConfig,
          unitName: 'set01-legacy',
          args: [],
          wait: false,
        });
        const legacyExit = await legacy.waitExit();
        t.eq('legacy root key fails startup', legacyExit.code !== 0, true);
        t.includes('legacy root key asks to convert root into [roots]', legacyExit.stderr, '运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：');
        t.eq('legacy root key leaves the file untouched', await readText(legacyFile), legacyOriginal);

        // 6b) A single wrong field type drops only that field: valid settings
        //     survive and the damaged original is backed up before writeback.
        const partialConfig = join(tmp, 'partial-config');
        const partialDir = join(partialConfig, 'instances', 'set01-partial');
        await mkdir(partialDir, { recursive: true });
        const partialFile = join(partialDir, 'settings.toml');
        const partialOriginal = [
          'max_preview = "7K"',
          'archive_max_depth = "not-a-number"',
          'max_connections = 4294967296',
          'task_queue_limit = -1',
          `port = ${await freePort()}`,
          '[roots]',
          `default = ${JSON.stringify(realRoot)}`,
          '[plugins]',
          'format-prettier = false',
          'format-prettier-java = "not-a-bool"',
          '',
        ].join('\n');
        await writeFile(partialFile, partialOriginal);
        const partial = track(await spawnUnit({
          binary,
          configDir: partialConfig,
          unitName: 'set01-partial',
          args: [],
        }));
        // The runtime record can appear before the child's stderr pipe has flushed the startup warning; wait for the observable line instead of racing the pipe.
        const warningDeadline = Date.now() + 3000;
        while (Date.now() < warningDeadline && !partial.output().stderr.includes('warning: could not parse settings')) await sleep(25);
        const partialLog = partial.output().stderr;
        t.eq('partial settings corruption warns on stderr', partialLog.includes('warning: could not parse settings') && partialLog.includes('ignored invalid field'), true, partialLog);
        const partialWritten = await readText(partialFile);
        t.eq('partial corruption keeps valid fields', partialWritten.includes('max_preview = "7K"') && partialWritten.includes('format-prettier = false'), true, partialWritten);
        t.eq('partial corruption drops only invalid fields', partialWritten.includes('archive_max_depth = 2') && !partialWritten.includes('not-a-number') && !partialWritten.includes('not-a-bool'), true, partialWritten);
        t.eq('out-of-range connection limits are dropped to defaults on tolerant load', partialWritten.includes('max_connections = ') && partialWritten.includes('task_queue_limit = ') && !partialWritten.includes('4294967296') && !partialWritten.includes('task_queue_limit = -1'), true, partialWritten);
        t.eq('partial corruption backups the original bytes', await readText(`${partialFile}.bak`), partialOriginal);
        await partial.stop();

        // 7) A stored invalid resource limit fails startup before any writeback.
        const badLimitConfig = join(tmp, 'bad-limit-config');
        const badLimitDir = join(badLimitConfig, 'instances', 'set01-bad-limit');
        await mkdir(badLimitDir, { recursive: true });
        const badLimitFile = join(badLimitDir, 'settings.toml');
        const badLimitText = [`port = ${await freePort()}`, 'archive_max_bytes = "0"', '[roots]', `default = ${JSON.stringify(realRoot)}`, ''].join('\n');
        await writeFile(badLimitFile, badLimitText);
        const badLimit = await spawnUnit({ binary, configDir: badLimitConfig, unitName: 'set01-bad-limit', args: [], wait: false });
        const badExit = await badLimit.waitExit();
        t.eq('stored zero resource limit fails startup', badExit.code !== 0, true);
        t.eq('stored zero resource limit explains the failure', badExit.stderr.includes('压缩包最大体积上限必须大于 0'), true, badExit.stderr);
        t.eq('failing startup leaves settings.toml untouched', (await readText(badLimitFile)) === badLimitText, true);

        // 7b) A stored zero connection limit rejects startup with the same copy.
        const badConnConfig = join(tmp, 'bad-conn-config');
        const badConnDir = join(badConnConfig, 'instances', 'set01-bad-conn');
        await mkdir(badConnDir, { recursive: true });
        const badConnFile = join(badConnDir, 'settings.toml');
        const badConnText = [`port = ${await freePort()}`, 'max_connections = 0', '[roots]', `default = ${JSON.stringify(realRoot)}`, ''].join('\n');
        await writeFile(badConnFile, badConnText);
        const badConn = await spawnUnit({ binary, configDir: badConnConfig, unitName: 'set01-bad-conn', args: [], wait: false });
        const badConnExit = await badConn.waitExit();
        t.eq('stored zero max_connections fails startup', badConnExit.code !== 0, true);
        t.eq('stored zero max_connections explains the failure', badConnExit.stderr.includes('最大连接数必须是 1–4294967295 的整数'), true, badConnExit.stderr);
        t.eq('zero max_connections failure leaves settings.toml untouched', (await readText(badConnFile)) === badConnText, true);

        // 8) TLS certificate/key mixed between stored settings and explicit CLI.
        const certs = await createSelfSignedCert(tmp);
        const tlsConfig = join(tmp, 'tls-config');
        const tlsDir = join(tlsConfig, 'instances', 'set01-tls');
        await mkdir(tlsDir, { recursive: true });
        const tlsFile = join(tlsDir, 'settings.toml');
        await writeFile(tlsFile, [
          `port = ${await freePort()}`,
          `tls_cert = ${JSON.stringify(certs.cert)}`,
          '[roots]',
          `default = ${JSON.stringify(realRoot)}`,
          '',
        ].join('\n'));
        const tls = track(await spawnUnit({
          binary,
          configDir: tlsConfig,
          unitName: 'set01-tls',
          args: ['--port', String(await freePort()), '--tls-key', certs.key],
        }));
        t.eq('stored certificate plus explicit key starts HTTPS', tls.origin.startsWith('https://'), true);
        const tlsWritten = await readText(tlsFile);
        t.eq('mixed TLS sources are persisted together', tlsWritten.includes(`tls_cert = ${JSON.stringify(certs.cert)}`) && tlsWritten.includes(`tls_key = ${JSON.stringify(certs.key)}`), true, tlsWritten);
        await tls.stop();

        // Explicit empty TLS values clear both stored slots, restoring HTTP.
        const cleared = track(await spawnUnit({
          binary,
          configDir: tlsConfig,
          unitName: 'set01-tls',
          args: ['--port', String(await freePort()), '--tls-cert', '', '--tls-key', ''],
        }));
        t.eq('CLI empty TLS values restart the stored TLS unit over HTTP', cleared.origin.startsWith('http://'), true, cleared.output().stderr);
        const clearedText = await readText(tlsFile);
        t.eq('CLI empty TLS values remove both stored TLS fields', !clearedText.includes('tls_cert') && !clearedText.includes('tls_key'), true, clearedText);
        await cleared.stop();

        const halfTlsConfig = join(tmp, 'half-tls-config');
        const halfTlsDir = join(halfTlsConfig, 'instances', 'set01-half-tls');
        await mkdir(halfTlsDir, { recursive: true });
        const halfTlsFile = join(halfTlsDir, 'settings.toml');
        const halfTlsText = [
          `port = ${await freePort()}`,
          `tls_cert = ${JSON.stringify(certs.cert)}`,
          '[roots]',
          `default = ${JSON.stringify(realRoot)}`,
          '',
        ].join('\n');
        await writeFile(halfTlsFile, halfTlsText);
        const halfTls = await spawnUnit({ binary, configDir: halfTlsConfig, unitName: 'set01-half-tls', args: ['--port', String(await freePort())], wait: false });
        const halfExit = await halfTls.waitExit();
        t.eq('stored certificate without a key fails startup', halfExit.code !== 0, true);
        t.eq('incomplete TLS names both flags', halfExit.stderr.includes('--tls-cert') && halfExit.stderr.includes('--tls-key'), true, halfExit.stderr);
        t.eq('incomplete TLS failure leaves settings.toml untouched', (await readText(halfTlsFile)) === halfTlsText, true);
      } finally {
        for (const unit of started) await unit.stop().catch(() => {});
        await rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    },
  },
  {
    id: 'SET-02',
    title: '全局设置保存事务与回滚',
    browser: false,
    async run(t, ctx) {
      const { binary } = ctx;
      const realRoot = await realpath(ctx.fixtureRoot);
      const tmp = await mkdtemp(join(tmpdir(), 'mirador-set02-'));
      const configDir = join(tmp, 'config');
      await mkdir(configDir, { recursive: true });
      const realConfig = await realpath(configDir);
      const pluginsFile = join(configDir, 'plugins.toml');
      const trustFile = join(configDir, 'trust.toml');
      const toolsDir = join(configDir, 'tools');
      let global = null;
      try {
        // 1) The global page is plugins-only: no Trust rows, hidden revision or help.
        global = await openGlobal(binary, configDir);
        let page = await global.get();
        t.eq('global settings page loads', page.status, 200);
        t.includes('global page is the global editor', page.text, '<h1>全局设置</h1>');
        t.excludes('global page has no Trust path row', page.text, 'id="settings-trust-path"');
        t.excludes('global page has no Trust section', page.text, 'Trust 与安全级别');
        t.excludes('global page has no Trust list', page.text, 'settings-trust-list');
        t.excludes('global page has no Trust template', page.text, 'settings-trust-row-template');
        t.excludes('global page has no Trust help', page.text, 'data-help-trigger="trusted"');
        t.excludes('global page has no security-level help', page.text, 'data-help-trigger="security_level"');
        t.eq('global page has no trust_revision hidden field', hidden(page.text, 'trust_revision'), '');
        t.eq('global page keeps only csrf and plugins_revision', Object.keys(revisionFields(page.text)).sort(), ['csrf', 'plugins_revision']);
        let revisions = revisionFields(page.text);
        t.eq('missing plugins.toml revision is the missing token (distinct from empty)', revisions.plugins_revision, MISSING_REVISION);
        t.eq('no trust.toml exists before saving', exists(trustFile), false);

        // 2) Successful save: plugins.toml (0600) + content-addressed tool (0755).
        const toolBytes = Buffer.from(formatterProbeScript('biome', 'global transaction tool'));
        const toolDigest = sha256(toolBytes).slice(0, 12);
        const toolPath = join(realConfig, 'tools', `biome-${toolDigest}`);
        let saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_rustfmt: '/opt/rustfmt',
          formatter_file_biome: new Blob([toolBytes]),
        });
        t.eq('global save writes plugins and uploads a tool', [saved.status, saved.headers.get('location')], [303, '/settings?__mirador=settings']);
        const firstPluginsText = await readText(pluginsFile);
        t.includes('global save points plugins.toml at the uploaded tool', firstPluginsText, `biome = ${JSON.stringify(toolPath)}`);
        t.includes('global save keeps other formatter paths in the same transaction', firstPluginsText, 'rustfmt = "/opt/rustfmt"');
        t.eq('global save writes plugins.toml with private permissions', await modeOf(pluginsFile), 0o600);
        t.eq('uploaded tool is content-addressed, executable and intact', [exists(toolPath), await modeOf(toolPath), Buffer.compare(await readFile(toolPath), toolBytes)], [true, 0o755, 0]);
        t.eq('global save creates tools/ with 0755 permissions', await modeOf(toolsDir), 0o755);
        t.eq('global save keeps plugins.lock after commit', exists(join(configDir, 'plugins.lock')), true);
        t.eq('global save never creates trust.toml', exists(trustFile), false);
        page = await global.get();
        t.includes('global save sets the one-time saved notice', page.text, '全局设置已保存。');
        revisions = revisionFields(page.text);
        const firstRevision = revisions.plugins_revision;
        t.eq('global save refreshes the plugins revision to the raw bytes', firstRevision === sha256(await readFile(pluginsFile)) && firstRevision !== EMPTY_SHA256, true);

        // 3) JSON success reports only plugins_revision (no trust_revision).
        const jsonForm = new FormData();
        for (const [key, value] of Object.entries({ csrf: revisions.csrf, plugins_revision: revisions.plugins_revision, formatter_path_biome: '/opt/biome-json', action: 'save' })) jsonForm.append(key, value);
        const jsonSave = await fetch(global.url, { method: 'POST', headers: { cookie: global.cookie, accept: 'application/json' }, body: jsonForm });
        const jsonBody = await jsonSave.json();
        t.eq('global JSON save returns ok/action/redirect and the plugins revision', [jsonSave.status, jsonBody.ok, jsonBody.action, jsonBody.redirect, jsonBody.plugins_revision === sha256(await readFile(pluginsFile))], [200, true, 'save', '/settings?__mirador=settings', true]);
        t.eq('global JSON save omits trust_revision', 'trust_revision' in jsonBody, false);
        t.eq('global JSON save reclaims the tool it no longer references', await readdir(toolsDir), []);

        // 4) Revision conflicts write nothing: stale or missing plugins_revision.
        page = await global.get();
        revisions = revisionFields(page.text);
        await writeFile(pluginsFile, `${await readText(pluginsFile)}\n# external plugins edit\n`);
        const commentedPlugins = await readFile(pluginsFile);
        const staleUpload = Buffer.from(formatterProbeScript('biome', 'stale transaction upload'));
        const staleDigest = sha256(staleUpload).slice(0, 12);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          // The current saved path is the old-page echo of the same slot; the
          // upload replaces it (a different new path would be a 400 first).
          formatter_path_biome: '/opt/biome-json',
          formatter_file_biome: new Blob([staleUpload]),
        });
        let errorBody = await saved.text();
        t.eq('stale plugins_revision returns 409', saved.status, 409);
        t.includes('stale plugins revision explains the conflict', errorBody, '插件配置已被其他实例修改');
        t.includes('stale plugins error reopens the confirm dialog', errorBody, 'data-open-confirm="1"');
        t.eq('stale plugins save leaves plugins.toml untouched', Buffer.compare(await readFile(pluginsFile), commentedPlugins), 0);
        t.eq('stale plugins save writes no tool file', [(await readdir(toolsDir)).sort(), exists(join(realConfig, 'tools', `biome-${staleDigest}`))], [[], false]);

        page = await global.get();
        revisions = revisionFields(page.text);
        saved = await global.post({ csrf: revisions.csrf, formatter_path_biome: '/opt/no-revision', formatter_file_biome: new Blob([staleUpload]) });
        errorBody = await saved.text();
        t.eq('global save without plugins_revision is rejected', saved.status, 400);
        t.includes('missing plugins_revision error explains the failure', errorBody, '全局设置页缺少配置版本');
        t.eq('missing revision writes nothing', [Buffer.compare(await readFile(pluginsFile), commentedPlugins), exists(join(realConfig, 'tools', `biome-${staleDigest}`))], [0, false]);

        // 5) Unreadable plugins.toml target: prepare rejects the save before any
        //    tool write; the directory target stays, no temp/tool file remains.
        const pluginsBackup = await readFile(pluginsFile);
        await rm(pluginsFile, { force: true });
        await mkdir(pluginsFile, { recursive: true });
        page = await global.get();
        revisions = revisionFields(page.text);
        t.eq('directory plugins.toml reports the unreadable revision token', revisions.plugins_revision, UNREADABLE_REVISION);
        const rollbackUpload = Buffer.from(formatterProbeScript('rustfmt', 'rollback tool'));
        const rollbackDigest = sha256(rollbackUpload).slice(0, 12);
        const rollbackTool = join(realConfig, 'tools', `rustfmt-${rollbackDigest}`);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_file_rustfmt: new Blob([rollbackUpload]),
        });
        errorBody = await saved.text();
        t.eq('plugins commit failure returns 500', saved.status, 500);
        t.includes('plugins commit failure names plugins.toml', errorBody, 'plugins.toml');
        t.eq('plugins.toml is still a directory after the failed commit', (await stat(pluginsFile)).isDirectory(), true);
        t.eq('failed global save cleans its temp file', exists(join(configDir, 'plugins.toml.tmp')), false);
        t.eq('failed global save leaves no newly uploaded tool', exists(rollbackTool), false);
        t.eq('failed global save leaves no stale tool file', exists(toolPath), false);
        t.eq('failed global save does not create trust.toml', exists(trustFile), false);

        // Restore and verify the same session can save again after rollback.
        await rm(pluginsFile, { recursive: true, force: true });
        await writeFile(pluginsFile, pluginsBackup);
        page = await global.get();
        revisions = revisionFields(page.text);
        saved = await global.post({ csrf: revisions.csrf, plugins_revision: revisions.plugins_revision, formatter_path_biome: '/opt/biome-after-rollback', formatter_path_rustfmt: '/opt/rustfmt' });
        t.eq('save succeeds again after the rollback', saved.status, 303);
        t.includes('save after rollback persists the new formatter paths', await readText(pluginsFile), 'biome = "/opt/biome-after-rollback"');
        t.eq('restored plugins.toml keeps private permissions', await modeOf(pluginsFile), 0o600);
      } finally {
        if (global) await global.close().catch(() => {});
        await rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    },
  },
  {
    id: 'SET-03',
    title: 'plugins.toml 共享、诊断与 revision',
    browser: false,
    async run(t, ctx) {
      const { binary } = ctx;
      const realRoot = await realpath(ctx.fixtureRoot);
      const tmp = await mkdtemp(join(tmpdir(), 'mirador-set03-'));
      const configDir = join(tmp, 'config');
      const emptyPath = join(tmp, 'empty-path');
      const fakeBiome = join(tmp, 'fake-biome');
      await mkdir(configDir, { recursive: true });
      await mkdir(emptyPath, { recursive: true });
      await writeFile(fakeBiome, '#!/bin/sh\ncat\n');
      await chmod(fakeBiome, 0o755);
      const realConfig = await realpath(configDir);
      const pluginsFile = join(configDir, 'plugins.toml');
      const toolsDir = join(configDir, 'tools');
      const units = [];
      let global = null;
      const trackUnit = (unit) => {
        units.push(unit);
        return unit;
      };
      const startUnit = async (unitName) => trackUnit(await spawnUnit({
        binary,
        configDir,
        unitName,
        args: ['--root', ctx.fixtureRoot, '--port', String(await freePort())],
        env: { PATH: emptyPath },
      }));
      const uploadLimitValue = (html) => hidden(html, 'format_max_upload_bytes_value');
      const uploadLimitUnit = (html) => (/<select name="format_max_upload_bytes_unit"[^>]*>[\s\S]*?<option value="([^"]*)" selected>/.exec(html) || [])[1] ?? '';
      try {
        // 1) Fresh config dir: the plugins revision is the empty hash; default upload limit shown.
        global = await openGlobal(binary, configDir, { PATH: emptyPath });
        let page = await global.get();
        t.eq('global page loads on a fresh config dir', page.status, 200);
        let revisions = revisionFields(page.text);
        t.eq('missing plugins.toml revision is the missing token (distinct from empty)', revisions.plugins_revision, MISSING_REVISION);
        t.eq('default formatter upload limit is 256 MB', [uploadLimitValue(page.text), uploadLimitUnit(page.text)], ['256', 'M']);
        t.includes('global page renders formatter path rows', page.text, 'name="formatter_path_biome"');
        t.eq('missing plugins.toml disables no diagnostic on the global page', page.text.includes('plugin-diagnostics'), false);

        // 2) Run-unit settings page surfaces plugins.toml diagnostics; the legacy
        //    [plugins] table is silently ignored and not consumed by the host;
        //    the file is not rewritten by a run.
        const diagPlugins = [
          'format_max_upload_bytes = "0"',
          '[plugins]',
          'format-prettier = false',
          '[formatter_paths]',
          'black = "/opt/black"',
          'biome = "   "',
          'gofmt = "relative/gofmt"',
          '',
        ].join('\n');
        await writeFile(pluginsFile, diagPlugins);
        page = await global.get();
        t.eq('global page does not surface plugins.toml diagnostics', page.text.includes('plugin-diagnostics'), false);
        const diagUnit = await startUnit('set03-diag');
        const unitSettings = await openUnitSettings({
          binary,
          configDir,
          unitName: 'set03-diag',
          runtimeCode: diagUnit.record.code,
          env: { PATH: emptyPath },
        });
        const settingsPage = await fetchText(
          `${unitSettings.origin}/settings?__mirador=settings`,
          { headers: { cookie: unitSettings.cookie } },
        );
        t.eq('run-unit settings page loads with plugins.toml diagnostics', settingsPage.status, 200);
        const diagnosticsHtml = (/<ul class="plugin-diagnostics">([\s\S]*?)<\/ul>/.exec(settingsPage.text) || [])[1] || '';
        t.includes('settings page lists unknown formatter tool diagnostic', diagnosticsHtml, '未知的格式化器路径配置: black');
        t.includes('settings page lists zero upload limit diagnostic', diagnosticsHtml, '格式化器上传上限必须大于 0，已使用默认值');
        t.includes('settings page lists relative formatter path diagnostic', diagnosticsHtml, '无效的格式化器路径配置: gofmt（必须是服务器上的绝对路径）');
        t.excludes('legacy shared [plugins] table is ignored without a diagnostic', diagnosticsHtml, '已不再生效');
        t.excludes('empty formatter path is ignored without diagnostic', diagnosticsHtml, 'biome');
        t.eq('plugins.toml [plugins] override does not reach the host', /name="plugin:format-prettier"[^>]*checked/.test(settingsPage.text), true);
        const dataPage = await fetchText(`${diagUnit.origin}/data.json`);
        t.eq('host still uses built-in prettier when plugins.toml disables it', /data-format-provider="([^"]*)"/.exec(dataPage.text)?.[1], 'prettier-json');
        t.eq('running a unit does not rewrite plugins.toml', (await readText(pluginsFile)) === diagPlugins, true);
        await unitSettings.close();
        await diagUnit.stop();

        // 3) Revision hashes raw bytes; stale or missing revision writes nothing.
        const diagBytes = await readFile(pluginsFile);
        const diagRevision = sha256(diagBytes);
        page = await global.get();
        revisions = revisionFields(page.text);
        t.eq('plugins revision hashes the raw plugins.toml bytes', revisions.plugins_revision, diagRevision);
        await writeFile(pluginsFile, `${diagPlugins}\n# external plugins edit\n`);
        const commentedBytes = await readFile(pluginsFile);
        page = await global.get();
        revisions = revisionFields(page.text);
        t.eq('appending a comment changes the raw byte revision', revisions.plugins_revision !== diagRevision && revisions.plugins_revision === sha256(commentedBytes), true);
        const staleRevision = diagRevision;
        const uploadBlob = Buffer.from(formatterProbeScript('biome', 'stale upload'));
        let saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: staleRevision,
          formatter_file_biome: new Blob([uploadBlob]),
        });
        let errorBody = await saved.text();
        t.eq('stale plugins_revision returns 409', saved.status, 409);
        t.includes('stale plugins revision explains the conflict', errorBody, '插件配置已被其他实例修改');
        t.eq('stale plugins save leaves plugins.toml untouched', Buffer.compare(await readFile(pluginsFile), commentedBytes), 0);
        t.eq('stale plugins save writes no tool file', exists(toolsDir), false);

        page = await global.get();
        revisions = revisionFields(page.text);
        saved = await global.post({
          csrf: revisions.csrf,
          formatter_path_biome: '/opt/new-biome',
        });
        t.eq('global save without plugins_revision is rejected', saved.status, 400);
        t.includes('missing plugins_revision explains the failure', await saved.text(), '全局设置页缺少配置版本');
        t.eq('missing plugins_revision writes nothing', [Buffer.compare(await readFile(pluginsFile), commentedBytes), exists(toolsDir)], [0, false]);

        // 3b) Validation order: an old revision with a wrong formatter upload fails
        //     identity validation (400) before the revision check (409); a missing
        //     revision is rejected first with its own 400. Neither writes anything.
        const wrongUpload = Buffer.from('#!/bin/sh\necho "not a formatter"\nexit 0\n');
        const staleWrong = await global.post({
          csrf: revisions.csrf,
          plugins_revision: staleRevision,
          formatter_file_biome: new Blob([wrongUpload]),
        });
        const staleWrongBody = await staleWrong.text();
        t.eq('stale revision + wrong formatter file fails identity before revision', [
          staleWrong.status,
          staleWrongBody.includes('有 1 个格式化器未通过校验。'),
          staleWrongBody.includes('上传的文件不是 Biome 格式化器'),
          Buffer.compare(await readFile(pluginsFile), commentedBytes),
          exists(toolsDir),
        ], [400, true, true, 0, false]);
        const missingWrong = await global.post({
          csrf: revisions.csrf,
          formatter_file_biome: new Blob([wrongUpload]),
        });
        const missingWrongBody = await missingWrong.text();
        t.eq('missing revision + wrong formatter file reports the missing revision first', [
          missingWrong.status,
          missingWrongBody.includes('全局设置页缺少配置版本'),
          Buffer.compare(await readFile(pluginsFile), commentedBytes),
          exists(toolsDir),
        ], [400, true, 0, false]);

        // 4) Global save shape: drops the legacy [plugins] table, drops unknown/empty paths,
        //    keeps the upload limit when the form omits it, writes content-addressed
        //    tools with 0755, enforces the current limit, and honors a same-save raise.
        const seeded = [
          'format_max_upload_bytes = "128"',
          '[plugins]',
          'format-prettier = false',
          'format-prettier-java = true',
          '[formatter_paths]',
          'biome = "   "',
          'black = "/opt/black"',
          'rustfmt = "/nonexistent/rustfmt"',
          '',
        ].join('\n');
        await writeFile(pluginsFile, seeded);
        page = await global.get();
        revisions = revisionFields(page.text);
        t.eq('global page reads the seeded upload limit and path', [uploadLimitValue(page.text), uploadLimitUnit(page.text), hidden(page.text, 'formatter_path_biome'), hidden(page.text, 'formatter_path_rustfmt')], ['128', 'B', '', '/nonexistent/rustfmt']);

        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/biome',
          formatter_path_rustfmt: '',
        });
        t.eq('global save writes formatter paths', saved.status, 303);
        let writtenPlugins = await readText(pluginsFile);
        t.eq('global save keeps the upload limit when the field is omitted', writtenPlugins.includes('format_max_upload_bytes = "128"'), true);
        t.eq('global save drops the legacy shared [plugins] table', [
          writtenPlugins.includes('[plugins]'),
          writtenPlugins.includes('format-prettier'),
        ], [false, false]);
        t.eq('global save writes the canonical plugins.toml shape', [
          writtenPlugins.startsWith('format_max_upload_bytes = "128"\n'),
          writtenPlugins.includes('[formatter_paths]\n'),
        ], [true, true], writtenPlugins);
        t.eq('global save replaces formatter_paths and drops unknown/empty/cleared tools', [
          writtenPlugins.includes('biome = "/opt/biome"'),
          !writtenPlugins.includes('black'),
          !writtenPlugins.includes('rustfmt'),
        ], [true, true, true], writtenPlugins);
        page = await global.get();
        t.eq('global save refreshes the plugins revision to the new raw bytes', hidden(page.text, 'plugins_revision'), sha256(await readFile(pluginsFile)));

        // Upload a probe-aware tool: accepted under the seeded 128-byte limit.
        revisions = revisionFields(page.text);
        const rustBytes = paddedFormatterScript('rustfmt', 80, 'v1');
        t.eq('small upload fits the seeded limit', rustBytes.length <= 128, true);
        const rustDigest = sha256(rustBytes).slice(0, 12);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/biome',
          formatter_path_rustfmt: '',
          formatter_file_rustfmt: new Blob([rustBytes]),
        });
        t.eq('global save accepts a tool upload under the current limit', saved.status, 303);
        const rustTool = join(realConfig, 'tools', `rustfmt-${rustDigest}`);
        writtenPlugins = await readText(pluginsFile);
        t.eq('tool file is content-addressed and executable', [exists(rustTool), await modeOf(rustTool), Buffer.compare(await readFile(rustTool), rustBytes)], [true, 0o755, 0]);
        t.eq('tools directory uses 0755 permissions', await modeOf(toolsDir), 0o755);
        t.eq('plugins.lock is kept after a successful global save', exists(join(configDir, 'plugins.lock')), true);
        t.eq('plugins.toml points at the uploaded tool path', writtenPlugins.includes(`rustfmt = ${JSON.stringify(rustTool)}`), true, writtenPlugins);
        t.eq('other formatter paths survive an upload', writtenPlugins.includes('biome = "/opt/biome"'), true);

        page = await global.get();
        revisions = revisionFields(page.text);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/biome',
          formatter_path_rustfmt: '',
          formatter_file_rustfmt: new Blob([rustBytes]),
        });
        t.eq('uploading the same bytes reuses the content-addressed file', [saved.status, (await readdir(toolsDir)).sort()], [303, [`rustfmt-${rustDigest}`]]);
        t.eq('uploads store the canonical tool path in plugins.toml', (await readText(pluginsFile)).includes(`rustfmt = ${JSON.stringify(rustTool)}`), true);

        page = await global.get();
        revisions = revisionFields(page.text);
        const rustBytes2 = paddedFormatterScript('rustfmt', 80, 'v2');
        t.eq('second upload fits the seeded limit', rustBytes2.length <= 128, true);
        const rustDigest2 = sha256(rustBytes2).slice(0, 12);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/biome',
          formatter_path_rustfmt: '',
          formatter_file_rustfmt: new Blob([rustBytes2]),
        });
        t.eq('new bytes create a new file and reclaim the unreferenced old one', [saved.status, (await readdir(toolsDir)).sort()], [303, [`rustfmt-${rustDigest2}`]]);
        t.eq('plugins.toml points at the newest upload path', (await readText(pluginsFile)).includes(`rustfmt = ${JSON.stringify(join(realConfig, 'tools', `rustfmt-${rustDigest2}`))}`), true);

        // Oversized upload is rejected against the file limit; same-save raise accepts it.
        page = await global.get();
        revisions = revisionFields(page.text);
        const pluginsBeforeReject = await readFile(pluginsFile);
        const toolsBeforeReject = (await readdir(toolsDir)).sort();
        const bigBytes = paddedFormatterScript('biome', 200, 'big upload');
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/biome',
          formatter_path_rustfmt: '',
          formatter_file_biome: new Blob([bigBytes]),
        });
        errorBody = await saved.text();
        t.eq('upload over the current plugins.toml limit returns 413', saved.status, 413);
        t.includes('upload limit error names the current limit', errorBody, '可执行文件超过上传上限（128 字节）');
        t.eq('rejected upload writes no config or tool file', [
          Buffer.compare(await readFile(pluginsFile), pluginsBeforeReject),
          (await readdir(toolsDir)).sort(),
        ], [0, toolsBeforeReject]);

        page = await global.get();
        revisions = revisionFields(page.text);
        const bigDigest = sha256(bigBytes).slice(0, 12);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/biome',
          formatter_path_rustfmt: '',
          format_max_upload_bytes_value: '1024',
          format_max_upload_bytes_unit: 'B',
          formatter_file_biome: new Blob([bigBytes]),
        });
        t.eq('raising the upload limit in the same save accepts the upload', saved.status, 303);
        writtenPlugins = await readText(pluginsFile);
        const bigTool = join(realConfig, 'tools', `biome-${bigDigest}`);
        t.eq('same-save limit is persisted', writtenPlugins.includes('format_max_upload_bytes = "1024"'), true, writtenPlugins);
        t.eq('same-save upload is written and referenced', [
          exists(bigTool),
          await modeOf(bigTool),
          Buffer.compare(await readFile(bigTool), bigBytes),
          writtenPlugins.includes(`biome = ${JSON.stringify(bigTool)}`),
        ], [true, 0o755, 0, true]);
        t.eq('unreferenced tool files are reclaimed after the upload commit (including the cleared rustfmt path)', (await readdir(toolsDir)).sort(), [`biome-${bigDigest}`]);
        page = await global.get();
        t.eq('global page reflects the new upload limit and revision', [uploadLimitValue(page.text), uploadLimitUnit(page.text), hidden(page.text, 'plugins_revision')], ['1024', 'B', sha256(await readFile(pluginsFile))]);

        // Dual-value rule: a new path + file is a 400 and writes nothing;
        // the current managed path + file is the old-page echo and replaces.
        revisions = revisionFields(page.text);
        const pluginsBeforeDual = await readFile(pluginsFile);
        const toolsBeforeDual = (await readdir(toolsDir)).sort();
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: '/opt/conflict-biome',
          formatter_file_biome: new Blob([Buffer.from('#!/bin/sh\n# conflict\n')]),
        });
        errorBody = await saved.text();
        t.eq('new formatter path + file returns 400', saved.status, 400);
        t.includes('dual-value error names the formatter', errorBody, '格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。');
        t.eq('dual-value conflict writes no config or tool file', [
          Buffer.compare(await readFile(pluginsFile), pluginsBeforeDual),
          (await readdir(toolsDir)).sort(),
        ], [0, toolsBeforeDual]);

        const echoBytes = Buffer.from(formatterProbeScript('biome', 'echo replace'));
        const echoDigest = sha256(echoBytes).slice(0, 12);
        const echoTool = join(realConfig, 'tools', `biome-${echoDigest}`);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: bigTool,
          formatter_file_biome: new Blob([echoBytes]),
        });
        t.eq('current managed path + file treats the path as echo and replaces it', saved.status, 303);
        writtenPlugins = await readText(pluginsFile);
        t.eq('echo replacement points plugins.toml at the new tool and reclaims the old one', [
          exists(echoTool),
          Buffer.compare(await readFile(echoTool), echoBytes),
          writtenPlugins.includes(`biome = ${JSON.stringify(echoTool)}`),
          exists(bigTool),
        ], [true, 0, true, false]);

        // The settings origin must not inherit the multipart extractor's 2 MiB
        // default body limit: a tool within the configured cap can be larger.
        page = await global.get();
        revisions = revisionFields(page.text);
        const largeBytes = paddedFormatterScript('biome', 2 * 1024 * 1024 + 512 * 1024, 'large upload');
        const largeDigest = sha256(largeBytes).slice(0, 12);
        const largeTool = join(realConfig, 'tools', `biome-${largeDigest}`);
        saved = await global.post({
          csrf: revisions.csrf,
          plugins_revision: revisions.plugins_revision,
          formatter_path_biome: hidden(page.text, 'formatter_path_biome'),
          format_max_upload_bytes_value: '4',
          format_max_upload_bytes_unit: 'M',
          formatter_file_biome: new Blob([largeBytes]),
        });
        t.eq('global save accepts a formatter upload larger than 2 MiB under the configured cap', [
          saved.status,
          exists(largeTool),
          await modeOf(largeTool),
          Buffer.compare(await readFile(largeTool), largeBytes),
        ], [303, true, 0o755, 0], largeBytes.length);
        page = await global.get();
        t.eq('same-save cap raise for the large upload is persisted', [uploadLimitValue(page.text), uploadLimitUnit(page.text)], ['4', 'M']);
        t.eq('large upload is registered in plugins.toml', (await readText(pluginsFile)).includes(`biome = ${JSON.stringify(largeTool)}`), true);

        // 5) formatter_paths are shared and take effect at host start, not per request.
        await writeFile(pluginsFile, `[formatter_paths]\nbiome = ${JSON.stringify(await realpath(fakeBiome))}\n`);
        const pathUnitA = await startUnit('set03-path-a');
        const providerA = async () => /data-format-provider="([^"]*)"/.exec((await fetchText(`${pathUnitA.origin}/data.json`)).text)?.[1] ?? '';
        const providerADocument = await fetchText(`${pathUnitA.origin}/data.json`);
        t.eq('configured formatter path is used by a newly started unit', [/data-format-provider="([^"]*)"/.exec(providerADocument.text)?.[1], /data-format-engine="([^"]*)"/.exec(providerADocument.text)?.[1]], ['system-biome-json', 'system']);
        await writeFile(pluginsFile, 'format_max_upload_bytes = "256M"\n');
        t.eq('running unit keeps the formatter path loaded at startup', await providerA(), 'system-biome-json');
        await pathUnitA.stop();
        const pathUnitB = await startUnit('set03-path-b');
        t.eq('a later unit picks up the shared plugins.toml change', /data-format-provider="([^"]*)"/.exec((await fetchText(`${pathUnitB.origin}/data.json`)).text)?.[1], 'prettier-json');
        await pathUnitB.stop();
      } finally {
        if (global) await global.close().catch(() => {});
        for (const unit of units) await unit.stop().catch(() => {});
        await rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    },
  },
];
