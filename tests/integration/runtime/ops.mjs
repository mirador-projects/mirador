import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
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

const FORBIDDEN = ['运行码', '类型', '提示', '下一步', '设置页未启动', '…'];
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
              for (const cols of [120, 80, 60, 40]) {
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
                const firstColumn = run.text
                  .split('\n')
                  .filter((line) => line.length > 0 && !/^\s/.test(line))
                  .map((line) => line.trim().split(/\s+/)[0])
                  .join('');
                const showsName = (name) => run.text.includes(name) || firstColumn.includes(name);
                t(`TTY at ${cols} shows both instances`, showsName('team-alpha') && showsName('beta'),
                  JSON.stringify({ firstColumn, tail: run.text.slice(0, 400) }));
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
              t.eq('beta instance was live during the check', Boolean(beta.port), true);
            },
          );
        },
      );
    },
  },
];
