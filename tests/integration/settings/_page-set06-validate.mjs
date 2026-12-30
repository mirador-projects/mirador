// Formatter identity validation on the global settings page: streaming
// progress for 9 probes, all-error listing, locate buttons, inline errors.
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  newGlobalSettingsLink,
  openPage,
  setFileBytes,
  setValue,
  waitFor,
  waitMounted,
} from './_page-helpers.mjs';

const COMMANDS = [
  'biome', 'rustfmt', 'gofmt', 'ruff', 'clang-format',
  'shfmt', 'fish_indent', 'stylua', 'tombi',
];

const toolScript = (command, delay = 0) =>
  `#!/bin/sh\nif [ "$1" = "--version" ]; then ${delay ? `sleep ${delay}; ` : ''}echo "${command} 1.0"; exit 0; fi\nexit 1\n`;

const wrongScript = (delay = 0) =>
  `#!/bin/sh\nif [ "$1" = "--version" ]; then ${delay ? `sleep ${delay}; ` : ''}echo "unrelated-tool 1.0"; exit 0; fi\nexit 1\n`;

async function writeTool(dir, name, content) {
  const path = join(dir, name);
  await writeFile(path, content);
  await chmod(path, 0o755);
  return path;
}

async function fillPaths(page, mapping) {
  for (const [command, path] of Object.entries(mapping)) {
    await setValue(page, `input[name="formatter_path_${command}"]`, path);
  }
}

async function leftovers(configDir) {
  return (await readdir(configDir)).filter((name) => name.startsWith('.mirador-probe-'));
}

export async function runFormatterValidation(t, ctx, server, configDir) {
  const dir = await mkdtemp(join(tmpdir(), 'mirador-set06-validate-'));
  try {
    const validPath = {};
    for (const command of COMMANDS) {
      validPath[command] = await writeTool(dir, `valid-${command}`, toolScript(command, 0.14));
    }
    const wrongPath = await writeTool(dir, 'wrong', wrongScript(0.12));
    const wrongUpload = wrongScript(0.12);

    // ---------- 1) 9 fields all valid: real streamed progress, then save ----
    const page = await openPage(ctx.browser, newGlobalSettingsLink(server), { width: 1440, height: 1000 });
    try {
      await waitMounted(page);
      await fillPaths(page, validPath);
      await page.evaluate(`document.querySelector('#global-settings-form button[type="submit"][name="action"]').click()`);
      await page.waitFor(`document.getElementById('settings-confirm-dialog')?.open === true && document.querySelectorAll('#settings-confirm-changes-list .settings-confirm-item').length === 9`, 3000);
      await page.evaluate(`(() => {
        window.__progressTexts = [];
        window.__progressEntries = [];
        window.__sawIntermediate = false;
        window.__saveToastSeen = false;
        const snap = () => {
          const row = document.getElementById('settings-confirm-busy');
          if (!row || row.hidden) return;
          const text = document.getElementById('settings-confirm-busy-text')?.textContent || '';
          const bar = document.getElementById('settings-confirm-progress');
          const dialog = document.getElementById('settings-confirm-dialog');
          const list = document.getElementById('settings-confirm-changes-list');
          if (/（[1-8]\\/9）/.test(text)) window.__sawIntermediate = true;
          window.__progressTexts.push(text);
          window.__progressEntries.push({
            text,
            barHidden: bar?.hidden === true,
            now: bar?.getAttribute('aria-valuenow'),
            max: bar?.getAttribute('aria-valuemax'),
            valueText: bar?.getAttribute('aria-valuetext'),
            confirmDisabled: document.getElementById('settings-confirm-confirm')?.disabled === true,
            cancelDisabled: document.getElementById('settings-confirm-cancel')?.disabled === true,
            dialogBusy: dialog?.getAttribute('aria-busy'),
            activeId: document.activeElement?.id || document.activeElement?.tagName,
            dialogOutline: getComputedStyle(dialog).outlineStyle,
            listOutline: getComputedStyle(list).outlineStyle,
            listFocusVisible: list.matches(':focus-visible'),
          });
        };
        new MutationObserver(snap).observe(document.getElementById('settings-confirm-form'), {
          subtree: true, childList: true, characterData: true, attributes: true,
        });
        new MutationObserver(() => {
          const toast = document.getElementById('mirador-toast');
          if (toast?.textContent === '保存成功') window.__saveToastSeen = true;
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
        snap();
      })()`);
      await page.evaluate(`document.getElementById('settings-confirm-confirm').click()`);
      // Record focus/ring state at every busy-row snapshot in the MutationObserver
      // instead of racing a live DOM read against a fast probe stream.
      t.eq('validation progress reaches intermediate steps', await page.waitFor('window.__sawIntermediate === true', 4000), true);
      const focusDuringSave = await page.evaluate(`(() => {
        const entries = window.__progressEntries;
        return {
          entries: entries.length,
          activeIds: [...new Set(entries.map((entry) => entry.activeId))],
          dialogOutlines: [...new Set(entries.map((entry) => entry.dialogOutline))],
          listOutlines: [...new Set(entries.map((entry) => entry.listOutline))],
          listFocusVisible: entries.some((entry) => entry.listFocusVisible),
        };
      })()`);
      t.eq('validation keeps focus on the dialog instead of the scrollable change list', [focusDuringSave.entries > 0, focusDuringSave.activeIds], [true, ['settings-confirm-dialog']]);
      t.eq('busy dialog and change list show no focus ring while probing',
        [focusDuringSave.dialogOutlines, focusDuringSave.listOutlines, focusDuringSave.listFocusVisible],
        [['none'], ['none'], false]);
      t.eq('all-valid global save shows the success toast', await page.waitFor('window.__saveToastSeen === true', 12000), true);
      const progress = await page.evaluate(`(() => {
        const texts = [...new Set(window.__progressTexts)];
        const start = window.__progressEntries.find((entry) => entry.text === '正在校验格式化器…（0/9）');
        const done = window.__progressEntries.find((entry) => entry.text === '正在校验格式化器…（9/9）');
        return {
          texts,
          start,
          done,
          intermediate: texts.some((text) => /（[1-8]\\/9）/.test(text)),
          dialogClosed: document.getElementById('settings-confirm-dialog')?.open === false,
          busyHidden: document.getElementById('settings-confirm-busy')?.hidden === true,
          confirmDisabled: document.getElementById('settings-confirm-confirm')?.disabled,
          cancelDisabled: document.getElementById('settings-confirm-cancel')?.disabled,
          dialogBusy: document.getElementById('settings-confirm-dialog')?.getAttribute('aria-busy'),
        };
      })()`);
      t.eq('all-valid save streams real formatter validation progress for all 9 fields',
        progress.texts.includes('正在校验格式化器…（0/9）') && progress.intermediate && progress.texts.includes('正在校验格式化器…（9/9）'), true, JSON.stringify(progress.texts));
      t.eq('progress row exposes a progressbar and keeps the dialog busy while checks run',
        progress.start?.barHidden === false && progress.start?.max === '9' && progress.start?.now === '0'
        && progress.start?.valueText === '正在校验格式化器…（0/9）'
        && progress.start?.confirmDisabled && progress.start?.cancelDisabled && progress.start?.dialogBusy === 'true',
        true, JSON.stringify(progress.start));
      t.eq('progress reaches 9/9 with the bar filled before the dialog closes',
        progress.done?.now === '9' && progress.done?.barHidden === false && progress.done?.valueText === '正在校验格式化器…（9/9）', true, JSON.stringify(progress.done));
      t.eq('after all-valid save the busy row is hidden, buttons re-enabled and dialog closed',
        [progress.dialogClosed, progress.busyHidden, progress.confirmDisabled, progress.cancelDisabled, progress.dialogBusy],
        [true, true, false, false, null]);
      const plugins = await readFile(join(configDir, 'plugins.toml'), 'utf8');
      t.eq('all 9 validated formatter paths are written to plugins.toml',
        COMMANDS.every((command) => plugins.includes(`${command} = ${JSON.stringify(validPath[command])}`)), true, plugins);
      t.eq('successful validation leaves no temporary probe files', await leftovers(configDir), []);
      await waitFor(page, "document.getElementById('mirador-toast') === null", 3000);
    } finally {
      await page.close();
    }

    // ---------- 2) 9 fields with 3 mistakes: list all, locate, retry --------
    const pluginsBefore = await readFile(join(configDir, 'plugins.toml'), 'utf8');
    const toolsBefore = (await readdir(join(configDir, 'tools')).catch(() => [])).sort();
    const page2 = await openPage(ctx.browser, newGlobalSettingsLink(server), { width: 1440, height: 1000 });
    try {
      await waitMounted(page2);
      await setFileBytes(page2, 'input[name="formatter_file_biome"]', 'fake-biome', 0, { text: wrongUpload });
      await setFileBytes(page2, 'input[name="formatter_file_rustfmt"]', 'fake-rustfmt', 0, { text: wrongUpload });
      await page2.waitFor(`document.querySelector('input[name="formatter_path_biome"]')?.closest('.path-picker')?.dataset.state === 'selected' && document.querySelector('input[name="formatter_path_rustfmt"]')?.closest('.path-picker')?.dataset.state === 'selected'`, 2500);
      await fillPaths(page2, {
        gofmt: wrongPath,
        ruff: validPath.ruff,
        'clang-format': validPath['clang-format'],
        shfmt: validPath.shfmt,
        fish_indent: validPath.fish_indent,
        stylua: validPath.stylua,
        tombi: validPath.tombi,
      });
      await page2.evaluate(`document.querySelector('#global-settings-form button[type="submit"][name="action"]').click()`);
      await page2.waitFor(`document.getElementById('settings-confirm-dialog')?.open === true && document.querySelectorAll('#settings-confirm-changes-list .settings-confirm-item').length === 9`, 3000);
      await page2.evaluate(`document.getElementById('settings-confirm-confirm').click()`);
      const errorsShown = await page2.waitFor(`document.querySelectorAll('.settings-confirm-error-row').length === 3 && document.getElementById('settings-confirm-errors') !== null`, 12000);
      const state = await page2.evaluate(`(() => {
        const rows = [...document.querySelectorAll('.settings-confirm-error-row')];
        const first = rows[0]?.querySelector('.settings-dialog-goto');
        return {
          dialogOpen: document.getElementById('settings-confirm-dialog')?.open,
          dialogBusy: document.getElementById('settings-confirm-dialog')?.getAttribute('aria-busy'),
          busyHidden: document.getElementById('settings-confirm-busy')?.hidden,
          summary: document.querySelector('.settings-confirm-error-summary')?.textContent,
          rows: rows.map((row) => ({
            message: row.querySelector('.settings-profile-error')?.textContent.trim(),
            icon: row.querySelector('.settings-profile-error .icon')?.dataset.icon,
            button: row.querySelector('.settings-dialog-goto')?.textContent,
            buttonClass: row.querySelector('.settings-dialog-goto')?.className,
            aria: row.querySelector('.settings-dialog-goto')?.getAttribute('aria-label'),
          })),
          focusText: document.activeElement?.textContent?.trim(),
          focusClass: document.activeElement?.className,
          confirmDisabled: document.getElementById('settings-confirm-confirm')?.disabled,
          cancelDisabled: document.getElementById('settings-confirm-cancel')?.disabled,
          errorAreaHidden: document.getElementById('settings-confirm-error-area')?.hidden,
          singleHidden: document.getElementById('settings-confirm-error')?.hidden,
          gotoHidden: document.getElementById('settings-confirm-goto')?.hidden,
          inlineErrors: [...document.querySelectorAll('.settings-field-error:not([hidden])')].map((el) => el.textContent.trim()),
          inlineIcons: document.querySelectorAll('.settings-field-error .icon[data-icon="error"]').length,
          invalidPickers: document.querySelectorAll('.path-picker.is-invalid').length,
          selectedChips: [...document.querySelectorAll('.path-picker[data-state="selected"] .path-picker-chip-label')].map((el) => el.textContent),
          focusRing: first ? { outlineOffset: getComputedStyle(first).outlineOffset, outlineStyle: getComputedStyle(first).outlineStyle } : null,
        };
      })()`);
      t.eq('multi-error validation keeps the dialog open with the summary and all three rows',
        errorsShown && state.dialogOpen && state.dialogBusy === null && state.busyHidden
        && state.confirmDisabled === false && state.cancelDisabled === false
        && state.summary === '有 3 个格式化器未通过校验。' && state.rows.length === 3
        && state.errorAreaHidden === false && state.singleHidden === true && state.gotoHidden === true,
        true, JSON.stringify(state));
      t.eq('multi-error rows carry upload/path messages, alert icons, locate buttons and accessible labels', state.rows, [
        {
          message: '上传的文件不是 Biome 格式化器，请选择对应的可执行文件。',
          icon: 'error',
          button: '定位',
          buttonClass: 'action settings-dialog-goto',
          aria: '定位到「Web/JSON/文档/配置 · Biome」',
        },
        {
          message: '上传的文件不是 rustfmt 格式化器，请选择对应的可执行文件。',
          icon: 'error',
          button: '定位',
          buttonClass: 'action settings-dialog-goto',
          aria: '定位到「Rust · rustfmt」',
        },
        {
          message: '这个路径不是 gofmt 格式化器，请查看后重填。',
          icon: 'error',
          button: '定位',
          buttonClass: 'action settings-dialog-goto',
          aria: '定位到「Go · gofmt」',
        },
      ]);
      t.eq('multi-error list focuses the first locate button using the shared action button style',
        state.focusText === '定位' && state.focusClass.includes('settings-dialog-goto')
        && state.focusClass.includes('action'), true, JSON.stringify({ focus: state.focusText, cls: state.focusClass }));
      t.eq('validation failure marks all three fields inline before any locate click',
        state.inlineErrors.length === 3 && state.inlineIcons === 3 && state.invalidPickers === 3
        && state.selectedChips.join('|') === '已选：fake-biome|已选：fake-rustfmt'
        && state.inlineErrors.includes('上传的文件不是 Biome 格式化器，请选择对应的可执行文件。')
        && state.inlineErrors.includes('上传的文件不是 rustfmt 格式化器，请选择对应的可执行文件。')
        && state.inlineErrors.includes('这个路径不是 gofmt 格式化器，请查看后重填。'),
        true, JSON.stringify(state));
      t.eq('failed validation writes no config or tool files and leaves no probe temp files',
        [await readFile(join(configDir, 'plugins.toml'), 'utf8') === pluginsBefore,
          JSON.stringify((await readdir(join(configDir, 'tools')).catch(() => [])).sort()) === JSON.stringify(toolsBefore),
          await leftovers(configDir)],
        [true, true, []]);

      // Clicking the second locate closes the dialog and focuses its picker.
      await page2.evaluate(`document.querySelectorAll('.settings-confirm-error-row .settings-dialog-goto')[1].click()`);
      await page2.waitFor(`document.getElementById('settings-confirm-dialog')?.open === false`, 2500);
      const located = await page2.evaluate(`({
        dialogOpen: document.getElementById('settings-confirm-dialog')?.open,
        active: document.activeElement?.name || document.activeElement?.className || '',
        errorListGone: document.getElementById('settings-confirm-errors') === null,
        inlineErrors: document.querySelectorAll('.settings-field-error:not([hidden])').length,
        invalidPickers: document.querySelectorAll('.path-picker.is-invalid').length,
        pickerFocused: document.querySelector('input[name="formatter_path_rustfmt"]')?.closest('.path-picker')?.matches(':focus-within') === true,
      })`);
      t.eq('locate closes the dialog, focuses the rustfmt file picker and keeps every inline error',
        located.dialogOpen === false && located.active === 'formatter_file_rustfmt' && located.errorListGone
        && located.inlineErrors === 3 && located.invalidPickers === 3 && located.pickerFocused, true, JSON.stringify(located));

      // Retry without fixing: all 9 non-empty fields are validated again.
      await page2.evaluate(`document.querySelector('#global-settings-form button[type="submit"][name="action"]').click()`);
      await page2.waitFor(`document.getElementById('settings-confirm-dialog')?.open === true`, 3000);
      await page2.evaluate(`document.getElementById('settings-confirm-confirm').click()`);
      const retried = await page2.waitFor(`document.querySelectorAll('.settings-confirm-error-row').length === 3 && document.querySelector('.settings-confirm-error-summary')?.textContent === '有 3 个格式化器未通过校验。'`, 12000);
      t.eq('retrying still reports all three formatter errors and writes nothing',
        retried && await readFile(join(configDir, 'plugins.toml'), 'utf8') === pluginsBefore
        && JSON.stringify((await readdir(join(configDir, 'tools')).catch(() => [])).sort()) === JSON.stringify(toolsBefore), true);
      await page2.evaluate(`document.getElementById('settings-confirm-cancel').click()`);
      t.eq('cancelling after a failed validation closes the dialog and keeps inline errors',
        await page2.waitFor(`document.getElementById('settings-confirm-dialog')?.open === false`, 2000)
        && await page2.evaluate(`document.querySelectorAll('.settings-field-error:not([hidden])').length === 3`), true);
    } finally {
      await page2.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
