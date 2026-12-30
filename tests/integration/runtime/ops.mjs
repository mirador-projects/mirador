import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPty, withServer } from '../../support/harness.mjs';
import { feature as run07 } from './_ops-run07.mjs';
import { feature as run08 } from './_ops-run08.mjs';
import { feature as run09 } from './_ops-run09.mjs';

function isWide(code) {
  return (code >= 0x1100 && code <= 0x115f)
    || (code >= 0x2e80 && code <= 0x303e)
    || (code >= 0x3041 && code <= 0x33ff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0xa000 && code <= 0xa4cf)
    || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xfe30 && code <= 0xfe4f)
    || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6)
    || (code >= 0x1f300 && code <= 0x1faff)
    || (code >= 0x20000 && code <= 0x3fffd);
}

function displayWidth(text) {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) continue;
    width += isWide(code) ? 2 : 1;
  }
  return width;
}

function runCli(binary, args, { env = {}, encoding = 'utf8' } = {}) {
  return spawnSync(binary, args, {
    env: { ...process.env, ...env },
    encoding,
    timeout: 20000,
  });
}

// Run a command under a real PTY with optional COLUMNS control. `runPty`
// always exports a valid COLUMNS; this helper covers the missing/invalid
// width fallback paths (ioctl / 100 default) without changing the harness.
function runPtyRaw(binary, args, { env = {}, columns, rows = 40, timeoutMs = 30000 } = {}) {
  const quote = (value) => `{${String(value).replaceAll('\\', '\\\\').replaceAll('}', '\\}')}}`;
  const prefix = columns === undefined ? '' : `env COLUMNS=${columns} LINES=${rows} `;
  const script = [
    'log_user 0',
    `set timeout ${Math.max(1, Math.ceil(timeoutMs / 1000))}`,
    `spawn ${prefix}${quote(binary)} ${args.map(quote).join(' ')}`,
    'set output ""',
    'expect {',
    '  -re {(.|\\n)+} { append output $expect_out(0,string); exp_continue }',
    '  eof {}',
    '  timeout { exit 124 }',
    '}',
    'puts -nonewline $output',
  ].join('\n');
  const baseEnv = { ...process.env, ...env };
  if (columns === undefined) {
    delete baseEnv.COLUMNS;
    delete baseEnv.LINES;
  }
  const result = spawnSync('expect', ['-c', script], { env: baseEnv, encoding: 'utf8', timeout: timeoutMs });
  const text = String(result.stdout || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  return { ...result, text };
}

function firstColumnText(text) {
  return text
    .split('\n')
    .filter((line) => line.length > 0 && !/^\s/.test(line))
    .map((line) => line.trim().split(/\s+/)[0])
    .join('');
}

function showsInstance(text, name) {
  return text.includes(name) || firstColumnText(text).includes(name);
}

const FORBIDDEN = ['运行码', '类型', '提示', '下一步', '设置页未启动', '…', '...'];
const LABELS = ['运行单元', '主地址', '设置页地址', '根目录', '配置目录'];

export const features = [
  run07,
  run08,
  run09,
  {
    id: 'RUN-10',
    title: 'instances 输出（TTY/TSV/JSON）',
    browser: false,
    async run(t, ctx) {
      const configDir = join(ctx.fixtureTempDir, 'config');
      await withServer(
        { root: ctx.fixtureRoot, unitName: 'team-alpha', configDir },
        async (team) => {
          await withServer(
            { root: ctx.fixtureRoot, unitName: 'beta', configDir, noSettings: true },
            async (beta) => {
              for (const cols of [160, 120, 80, 60, 46, 45, 40]) {
                const run = runPty(team.binary, ['instances'], {
                  cols,
                  env: { MIRADOR_CONFIG_DIR: configDir },
                });
                t.eq(`instances TTY at ${cols} columns exits 0`, run.status, 0);
                const lines = run.text.trimEnd().split('\n');
                for (const forbidden of FORBIDDEN) {
                  t.excludes(`TTY at ${cols} has no ${forbidden}`, run.text, forbidden);
                }
                t.eq(
                  `TTY at ${cols} stays within terminal width`,
                  lines.every((line) => displayWidth(line) <= cols),
                  true,
                );
                for (const label of LABELS) {
                  t.includes(`TTY at ${cols} keeps ${label}`, run.text, label);
                }
                // Table cells wrap inside their column; a long unit name can
                // span two lines with other columns' text between the chunks.
                // Reassemble the first-column tokens (lines that start at the
                // left edge) so the assertion is independent of wrapping.
                t(
                  `TTY at ${cols} shows both instances`,
                  showsInstance(run.text, 'team-alpha') && showsInstance(run.text, 'beta'),
                  JSON.stringify({ firstColumn: firstColumnText(run.text), tail: run.text.slice(0, 400) }),
                );
                t.includes(`TTY at ${cols} shows unstarted settings`, run.text, '未启动');
                if (cols >= 46) {
                  t.eq(
                    `TTY at ${cols} keeps a single header row`,
                    lines[0].includes('运行单元') && lines[0].includes('主地址') && lines[0].includes('设置页地址') && lines[0].includes('根目录') && lines[0].includes('配置目录'),
                    true,
                  );
                  t.excludes(`TTY at ${cols} does not print settings-link next step`, run.text, 'mirador settings-link');
                } else {
                  t.eq(
                    `TTY at ${cols} uses the five-field stacked fallback`,
                    lines[0].startsWith('运行单元') && !lines[0].includes('主地址'),
                    true,
                  );
                  t.excludes(`TTY at ${cols} stacked fallback omits settings-link`, run.text, 'mirador settings-link');
                }
              }

              // Widths below the 40-column floor clamp to 40 and stay stacked.
              const clamped = runPty(team.binary, ['instances'], {
                cols: 30,
                env: { MIRADOR_CONFIG_DIR: configDir },
              });
              t.eq('TTY below the minimum width exits 0', clamped.status, 0);
              const clampedLines = clamped.text.trimEnd().split('\n');
              t.eq(
                'TTY below the minimum width clamps to the 40-column stacked layout',
                clampedLines[0].startsWith('运行单元') && !clampedLines[0].includes('主地址'),
                true,
              );
              t.eq(
                'TTY below the minimum width stays within 40 columns',
                clampedLines.every((line) => displayWidth(line) <= 40),
                true,
              );
              for (const label of LABELS) {
                t.includes(`TTY below the minimum width keeps ${label}`, clamped.text, label);
              }

              const atFloor = runPty(team.binary, ['instances'], {
                cols: 40,
                env: { MIRADOR_CONFIG_DIR: configDir },
              });
              t.eq('TTY below the minimum width renders exactly like the 40-column floor', clamped.text, atFloor.text);
              t.eq(
                'TTY below the minimum width still uses 40-column layout (a line wider than 30 columns)',
                clampedLines.some((line) => displayWidth(line) > 30),
                true,
              );

              // Invalid/missing COLUMNS fall back to the terminal ioctl or the
              // 100-column default; both must still render a usable table.
              for (const [label, fallback] of [
                ['invalid COLUMNS', runPty(team.binary, ['instances'], { cols: 'abc', env: { MIRADOR_CONFIG_DIR: configDir } })],
                ['missing COLUMNS', runPtyRaw(team.binary, ['instances'], { env: { MIRADOR_CONFIG_DIR: configDir } })],
              ]) {
                t.eq(`${label} fallback exits 0`, fallback.status, 0);
                const fallbackLines = fallback.text.trimEnd().split('\n');
                t.eq(
                  `${label} fallback keeps a single header row`,
                  fallbackLines[0].includes('运行单元') && fallbackLines[0].includes('主地址') && fallbackLines[0].includes('设置页地址') && fallbackLines[0].includes('根目录') && fallbackLines[0].includes('配置目录'),
                  true,
                );
                t.eq(
                  `${label} fallback stays within the default width`,
                  fallbackLines.every((line) => displayWidth(line) <= 100),
                  true,
                );
                t(
                  `${label} fallback lists both instances`,
                  showsInstance(fallback.text, 'team-alpha') && showsInstance(fallback.text, 'beta'),
                  JSON.stringify({ tail: fallback.text.slice(0, 400) }),
                );
                for (const forbidden of FORBIDDEN) {
                  t.excludes(`${label} fallback has no ${forbidden}`, fallback.text, forbidden);
                }
              }

              const tsv = runCli(team.binary, ['instances'], {
                env: { MIRADOR_CONFIG_DIR: configDir },
              });
              t.eq('non-TTY instances exits 0', tsv.status, 0);
              const tsvLines = tsv.stdout.trimEnd().split('\n');
              t.eq('TSV header keeps five columns', tsvLines[0], '运行单元\t根目录\t主地址\t设置页地址\t配置目录');
              const teamRow = tsvLines.find((line) => line.startsWith('team-alpha\t'));
              const betaRow = tsvLines.find((line) => line.startsWith('beta\t'));
              t.eq('TSV contains team-alpha row', Boolean(teamRow), true);
              t.eq('TSV contains beta row', Boolean(betaRow), true);
              const teamCells = (teamRow || '').split('\t');
              const betaCells = (betaRow || '').split('\t');
              t.eq('TSV rows have five cells', [teamCells.length, betaCells.length], [5, 5]);
              t.includes('TSV keeps full root path', betaCells[1], 'RUN-10');
              t.includes('TSV keeps full config dir', betaCells[4], join('instances', 'beta'));
              t.includes('TSV reports running settings origin', teamCells[3], 'http://127.0.0.1:');
              t.includes('TSV reports unstarted settings with link command', betaCells[3], '未启动（mirador settings-link beta）');

              const json = runCli(team.binary, ['instances', '--json'], {
                env: { MIRADOR_CONFIG_DIR: configDir },
              });
              t.eq('instances --json exits 0', json.status, 0);
              let records = [];
              try {
                records = JSON.parse(json.stdout);
              } catch (error) {
                t('instances --json emits parseable JSON', false, error.message);
              }
              t.eq('instances --json lists both units', records.map((item) => item.unit).sort(), ['beta', 'team-alpha']);
              const jsonTeam = records.find((item) => item.unit === 'team-alpha');
              const jsonBeta = records.find((item) => item.unit === 'beta');
              t.eq('JSON team settings_started is true', jsonTeam?.settings_started, true);
              t.eq('JSON beta settings_started is false', jsonBeta?.settings_started, false);
              t.eq('JSON beta settings origin is empty', jsonBeta?.settings_origin, '');
              t.eq('JSON beta exposes settings-link command', jsonBeta?.settings_link_command, 'mirador settings-link beta');
              t.includes('JSON keeps full root path', jsonBeta?.root || '', 'RUN-10');
              t.eq('JSON beta roots list has one named default root', jsonBeta?.roots, [{ name: 'default', path: jsonBeta?.root }]);
              t.eq('JSON team roots list is present', Array.isArray(jsonTeam?.roots) && jsonTeam.roots.length === 1, true);
              t.includes('JSON keeps full config dir', jsonBeta?.config_dir || '', join('instances', 'beta'));

              const emptyDir = await mkdtemp(join(tmpdir(), 'mirador-run10-empty-'));
              try {
                const empty = runCli(team.binary, ['instances'], {
                  env: { MIRADOR_CONFIG_DIR: emptyDir },
                });
                t.eq('empty instances prints the empty message', empty.stdout, '没有正在运行的 mirador 实例\n');
                const emptyJson = runCli(team.binary, ['instances', '--json'], {
                  env: { MIRADOR_CONFIG_DIR: emptyDir },
                });
                t.eq('empty instances --json prints []', JSON.parse(emptyJson.stdout), []);
              } finally {
                await rm(emptyDir, { recursive: true, force: true });
              }
              const betaPage = await fetch(`${beta.url}/hello.md`);
              t.eq('beta server still serves after the listing checks', betaPage.status, 200);
            },
          );
        },
      );

      // Multi-root TTY root column: `N 个根：名称1、名称2…` in declared order.
      await withServer(
        {
          roots: [{ name: '设计', path: ctx.fixtureRoot }, { name: '文档', path: ctx.fixtureRoot }],
          unitName: 'multi-root',
          configDir,
          noSettings: true,
        },
        async (multi) => {
          const wide = runPty(multi.binary, ['instances'], {
            cols: 160,
            env: { MIRADOR_CONFIG_DIR: configDir },
          });
          t.eq('multi-root TTY at 160 columns exits 0', wide.status, 0);
          const wideLines = wide.text.trimEnd().split('\n');
          t.eq(
            'multi-root TTY keeps a single header row',
            wideLines[0].includes('运行单元') && wideLines[0].includes('主地址') && wideLines[0].includes('设置页地址') && wideLines[0].includes('根目录') && wideLines[0].includes('配置目录'),
            true,
          );
          t.includes('multi-root TTY root column lists root names in declaration order', wide.text, '2 个根：设计、文档');
          t.eq('multi-root TTY stays within terminal width', wideLines.every((line) => displayWidth(line) <= 160), true);
          for (const forbidden of FORBIDDEN) {
            t.excludes(`multi-root TTY has no ${forbidden}`, wide.text, forbidden);
          }
          const multiJson = JSON.parse(
            runCli(multi.binary, ['instances', '--json'], { env: { MIRADOR_CONFIG_DIR: configDir } }).stdout,
          );
          const multiRow = multiJson.find((row) => row.unit === 'multi-root');
          t.eq('multi-root JSON root is null', multiRow?.root, null);
          t.eq('multi-root JSON roots keep declaration order', multiRow?.roots, [
            { name: '设计', path: await realpath(ctx.fixtureRoot) },
            { name: '文档', path: await realpath(ctx.fixtureRoot) },
          ]);
        },
      );
    },
  },
];
