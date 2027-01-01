// SET-11: root-list editor, row validation/first-error, confirmation baseline,
// multi-root runtime card, save-only root changes without a pending card and 1↔2 root save-and-restart.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { waitHttp, withServer } from '../../support/harness.mjs';
import {
  decodeEntities,
  fetchText,
  formValues,
  newSettingsLink,
  openGroup,
  openPage,
  openRunSession,
  postJson,
  realpath,
  setValue,
  waitFor,
  waitMounted,
  waitUntil,
} from './_page-helpers.mjs';

// `focusOut` is local: `_page-helpers` does not export a focus-out helper.
async function focusOut(page, selector) {
  return page.evaluate(
    `document.querySelector(${JSON.stringify(selector)})?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))`,
  );
}

async function submit(page, action = 'save') {
  return page.evaluate(`document.querySelector('button[value="${action}"]')?.click()`);
}

async function openDialog(page) {
  return waitFor(
    page,
    "document.getElementById('settings-confirm-dialog')?.open === true",
    3000,
  );
}

async function waitToastGone(page) {
  return waitUntil(
    () => page.evaluate("document.getElementById('mirador-toast') === null"),
    { timeout: 3000, interval: 80 },
  );
}

async function rootState(page) {
  return page.evaluate(`(() => {
    const editor = document.querySelector('[data-roots-editor]');
    const rows = [...document.querySelectorAll('[data-root-row]')].map((row) => {
      const name = row.querySelector('.settings-root-name');
      const path = row.querySelector('.settings-root-path');
      const del = row.querySelector('[data-root-delete]');
      return {
        id: row.dataset.rootId,
        nameField: name?.name || '',
        nameValue: name?.value ?? '',
        namePlaceholder: name?.getAttribute('placeholder') || '',
        nameInvalid: name?.getAttribute('aria-invalid') ?? null,
        pathField: path?.name || '',
        pathValue: path?.value ?? '',
        pathPlaceholder: path?.getAttribute('placeholder') || '',
        pathInvalid: path?.getAttribute('aria-invalid') ?? null,
        deleteDisabled: Boolean(del?.disabled),
        deleteLabel: del?.getAttribute('aria-label') || '',
        deleteTitle: del?.title || '',
        deleteIcon: del?.querySelector('.icon')?.dataset.icon || '',
      };
    });
    const visibleErrors = [...document.querySelectorAll('.settings-root-error, .settings-roots-error')]
      .filter((node) => !node.hidden && node.textContent)
      .map((node) => [node.id, node.textContent]);
    return {
      editor: Boolean(editor),
      editorInvalid: editor?.getAttribute('aria-invalid') ?? null,
      headers: [...document.querySelectorAll('.settings-root-columns span')].map((span) => span.textContent),
      rows,
      visibleErrors,
      active: document.activeElement?.getAttribute('name') || document.activeElement?.getAttribute('data-root-add') !== null ? (document.activeElement?.getAttribute('name') || 'add') : '',
      groupOpen: Boolean(editor?.closest('details')?.open),
      dialogOpen: Boolean(document.getElementById('settings-confirm-dialog')?.open),
      addText: document.querySelector('[data-root-add]')?.textContent?.trim() || '',
      addIcon: document.querySelector('[data-root-add] .icon')?.dataset.icon || '',
      addLabel: document.querySelector('[data-root-add]')?.dataset.label || '',
    };
  })()`);
}

async function confirmSummary(page) {
  return page.evaluate(`(() => {
    const items = [...document.querySelectorAll('#settings-confirm-changes-list .settings-confirm-item')];
    const rootItem = items.find((item) => item.querySelector('.settings-confirm-field')?.textContent === '根目录');
    return {
      title: document.getElementById('settings-confirm-title')?.textContent,
      desc: document.getElementById('settings-confirm-desc')?.textContent,
      confirmText: document.getElementById('settings-confirm-confirm')?.textContent,
      groups: [...document.querySelectorAll('.settings-confirm-group')].map((group) => [
        group.querySelector('.settings-confirm-group-title')?.textContent,
        group.querySelector('.settings-confirm-group-count')?.textContent,
      ]),
      labels: items.map((item) => item.querySelector('.settings-confirm-field')?.textContent),
      rootValue: rootItem?.querySelector('.settings-confirm-value')?.textContent || '',
    };
  })()`);
}

async function dialogState(page) {
  return page.evaluate(`(() => ({
    open: Boolean(document.getElementById('settings-confirm-dialog')?.open),
    error: document.getElementById('settings-confirm-error')?.textContent || '',
    errorHidden: Boolean(document.getElementById('settings-confirm-error')?.hidden),
    gotoHidden: Boolean(document.getElementById('settings-confirm-goto')?.hidden),
    gotoText: document.getElementById('settings-confirm-goto')?.textContent || '',
    confirmText: document.getElementById('settings-confirm-confirm')?.textContent || '',
  }))()`);
}

function rootsBaselineOf(html) {
  return JSON.parse(
    decodeEntities(
      /id="settings-roots-baseline" value="([^"]*)"/.exec(html)?.[1] || '[]',
    ),
  );
}

function chipsBetween(html, startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = endMarker ? html.indexOf(endMarker, Math.max(start, 0)) : html.length;
  if (start === -1) return [];
  const slice = html.slice(start, end === -1 ? html.length : end);
  return [...slice.matchAll(/<span class="settings-root-chip">([^<]*)<\/span>/g)].map(
    (match) => decodeEntities(match[1]),
  );
}

function runningChipsOf(html) {
  return chipsBetween(html, 'id="settings-runtime-banner"', 'settings-confirm-dialog');
}

async function closePage(page) {
  await page.close().catch(() => {});
}

export const set11 = {
  id: 'SET-11',
  title: '设置页根列表编辑器与多根运行状态',
  async run(t, ctx) {
    const root = await realpath(ctx.fixtureRoot);
    const secondRoot = await realpath(join(ctx.fixtureRoot, 'second'));
    const altRoot = await realpath(join(ctx.fixtureRoot, 'alt'));

    // ================= A. single-root editor, validation, first error ======
    await withServer(
      { root: ctx.fixtureRoot, unitName: 'set-11', noSettings: true },
      async (server) => {
        const settingsPath = join(server.configDir, 'instances', 'set-11', 'settings.toml');
        const readSettings = () => readFile(settingsPath, 'utf8').catch(() => '');
        const link = newSettingsLink(server);
        const page = await openPage(ctx.browser, link);
        try {
          t.eq('settings island mounts for SET-11', await waitMounted(page), true);
          await openGroup(page, '服务');
          const helpCopy = await page.evaluate(`(() => ({
            root: document.getElementById('settings-help-root')?.textContent || '',
            host: document.getElementById('settings-help-host')?.textContent || '',
          }))()`);
          t.includes('root help explains multi-root selection', helpCopy.root, '有多个根时，先选择目录再进入');
          t.includes('root help keeps the default root name', helpCopy.root, '启动时所在目录（名称 default）');
          t.includes('root help recommends a per-root read-only directory', helpCopy.root, '每个根使用单独的只读资料目录');
          t.includes('root help lists name rules and the 24 character limit', helpCopy.root, '长度不超过 24 个字符');
          t.includes('listening-scope help covers all roots', helpCopy.host, '局域网设备可读取所有根目录（含隐藏文件与 .git）');
          const initial = await rootState(page);
          t.eq('single-root editor renders one row, headers, placeholders, disabled delete and add button', {
            editor: initial.editor,
            headers: initial.headers,
            addText: initial.addText,
            addIcon: initial.addIcon,
            rows: initial.rows.map((row) => ({
              id: row.id,
              nameField: row.nameField,
              nameValue: row.nameValue,
              namePlaceholder: row.namePlaceholder,
              pathField: row.pathField,
              pathValue: row.pathValue,
              pathPlaceholder: row.pathPlaceholder,
              deleteDisabled: row.deleteDisabled,
              deleteLabel: row.deleteLabel,
              deleteTitle: row.deleteTitle,
              deleteIcon: row.deleteIcon,
            })),
          }, {
            editor: true,
            headers: ['名称', '目录路径', ''],
            addText: '添加根目录',
            addIcon: 'add',
            rows: [{
              id: '0',
              nameField: 'root_name_0',
              nameValue: 'default',
              namePlaceholder: '名称',
              pathField: 'root_path_0',
              pathValue: root,
              pathPlaceholder: '目录路径',
              deleteDisabled: true,
              deleteLabel: '删除根目录 default',
              deleteTitle: '删除根目录',
              deleteIcon: 'delete',
            }],
          });

          // Add row: appended, focused, both deletes enabled, delete label updates.
          await page.evaluate("document.querySelector('[data-root-add]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 2", 2000);
          const added = await rootState(page);
          t.eq('adding a root appends an empty row focused on its name input', {
            ids: added.rows.map((row) => row.id),
            nameValues: added.rows.map((row) => row.nameValue),
            active: added.active,
            deleteDisabled: added.rows.map((row) => row.deleteDisabled),
            newLabels: added.rows.map((row) => row.deleteLabel),
          }, {
            ids: ['0', '1'],
            nameValues: ['default', ''],
            active: 'root_name_1',
            deleteDisabled: [false, false],
            newLabels: ['删除根目录 default', '删除根目录'],
          });

          // Duplicate name (trimmed) is reported under the later row only.
          await setValue(page, '[name="root_name_0"]', '文档');
          await setValue(page, '[name="root_name_1"]', ' 文档 ');
          await focusOut(page, '[name="root_name_1"]');
          t.eq('duplicate root name shows under the later row with shared wording', await waitFor(
            page,
            "document.getElementById('settings-error-root_name_1')?.textContent === '根名「文档」重复，请换一个名称。'",
            2500,
          ), true);
          const dup = await rootState(page);
          t.eq('duplicate row is marked invalid, its delete label follows the trimmed name, row 0 stays clean', {
            row0Invalid: dup.rows[0].nameInvalid,
            row1Invalid: dup.rows[1].nameInvalid,
            errors: dup.visibleErrors,
            row1DeleteLabel: dup.rows[1].deleteLabel,
          }, {
            row0Invalid: null,
            row1Invalid: 'true',
            errors: [['settings-error-root_name_1', '根名「文档」重复，请换一个名称。']],
            row1DeleteLabel: '删除根目录 文档',
          });

          // Name rule matrix in the live editor.
          const nameCases = [
            ['a/b', '根名不能包含 /、\\、: 或控制字符。'],
            ['_assets', '根名「_assets」是保留名称，请换一个名称。'],
            ['a'.repeat(25), '根名不能超过 24 个字符。'],
          ];
          for (const [name, message] of nameCases) {
            await setValue(page, '[name="root_name_1"]', name);
            await focusOut(page, '[name="root_name_1"]');
            t.eq(`live name validation: ${JSON.stringify(name.slice(0, 8))}`, await waitFor(
              page,
              `document.getElementById('settings-error-root_name_1')?.textContent === ${JSON.stringify(message)}`,
              2000,
            ), true);
          }
          await setValue(page, '[name="root_name_1"]', '设计');
          await focusOut(page, '[name="root_name_1"]');
          t.eq('fixing the name clears the row error and updates the delete label', await waitFor(
            page,
            "document.getElementById('settings-error-root_name_1')?.hidden === true && document.querySelector('[name=root_name_1]').getAttribute('aria-invalid') === 'false' && document.querySelector('[data-root-row][data-root-id=\"1\"] [data-root-delete]').getAttribute('aria-label') === '删除根目录 设计'",
            2500,
          ), true);

          // Empty path is a row error; filling it clears the error.
          await focusOut(page, '[name="root_path_1"]');
          t.eq('empty path shows 根目录不能为空 under the row', await waitFor(
            page,
            "document.getElementById('settings-error-root_path_1')?.textContent === '根目录不能为空' && document.querySelector('[name=root_path_1]').getAttribute('aria-invalid') === 'true'",
            2500,
          ), true);
          await setValue(page, '[name="root_path_1"]', altRoot);
          await focusOut(page, '[name="root_path_1"]');
          t.eq('filling the path clears the row error', await waitFor(
            page,
            "document.getElementById('settings-error-root_path_1')?.hidden === true && document.querySelector('[name=root_path_1]').getAttribute('aria-invalid') === 'false'",
            2500,
          ), true);

          // Submitting a duplicate with 服务 collapsed expands and focuses it.
          await page.evaluate(`[...document.querySelectorAll('details.settings-group')]
            .find((group) => group.querySelector('.settings-summary-title')?.textContent === '服务').open = false`);
          await setValue(page, '[name="root_name_0"]', '设计');
          await submit(page, 'save');
          t.eq('collapsed-group submit expands 服务 and focuses the duplicate row name', await waitFor(
            page,
            "document.querySelector('[data-roots-editor]').closest('details').open && document.activeElement === document.querySelector('[name=root_name_1]') && document.getElementById('settings-error-root_name_1')?.textContent === '根名「设计」重复，请换一个名称。'",
            2500,
          ), true);
          t.eq('duplicate validation blocks the confirmation dialog', await page.evaluate("document.getElementById('settings-confirm-dialog')?.open"), false);
          await setValue(page, '[name="root_name_0"]', '文档');
          await focusOut(page, '[name="root_name_0"]');
          t.eq('restoring the earlier name clears the duplicate error', await waitFor(
            page,
            "document.getElementById('settings-error-root_name_1')?.hidden === true && document.querySelector('[name=root_name_1]').getAttribute('aria-invalid') === 'false'",
            2500,
          ), true);

          // Completely empty new row: submit blocks, both row errors show, name focused.
          await page.evaluate("document.querySelector('[data-root-add]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 3", 2000);
          const beforeEmptySave = await readSettings();
          await submit(page, 'save');
          t.eq('an empty new row blocks submit and focuses its name with row errors', await waitFor(
            page,
            "document.getElementById('settings-error-root_name_2')?.textContent === '根名不能为空。' && document.getElementById('settings-error-root_path_2')?.textContent === '根目录不能为空' && document.activeElement === document.querySelector('[name=root_name_2]')",
            2500,
          ), true);
          const emptyState = await rootState(page);
          t.eq('empty-row validation keeps the dialog closed and the 服务 group open', {
            dialogOpen: emptyState.dialogOpen,
            groupOpen: emptyState.groupOpen,
            nameInvalid: emptyState.rows[2].nameInvalid,
            pathInvalid: emptyState.rows[2].pathInvalid,
            active: emptyState.active,
            errors: emptyState.visibleErrors,
          }, {
            dialogOpen: false,
            groupOpen: true,
            nameInvalid: 'true',
            pathInvalid: 'true',
            active: 'root_name_2',
            errors: [
              ['settings-error-root_name_2', '根名不能为空。'],
              ['settings-error-root_path_2', '根目录不能为空'],
            ],
          });
          t.eq('blocked submit does not write settings.toml', await readSettings(), beforeEmptySave);

          // Server path error: confirmation stays open, row error + goto reveal.
          const missing = join(ctx.fixtureTempDir, 'set-11-missing-root');
          await setValue(page, '[name="root_name_2"]', '临时');
          await setValue(page, '[name="root_path_2"]', missing);
          await focusOut(page, '[name="root_path_2"]');
          await submit(page, 'save');
          t.eq('multi-row edits open confirmation with ordered 名称：路径 joined by ；', await openDialog(page), true);
          const confirm = await confirmSummary(page);
          t.eq('confirmation lists 根目录 as one 服务 item with every row in order', {
            groups: confirm.groups,
            labels: confirm.labels,
            rootValue: confirm.rootValue,
            confirmText: confirm.confirmText,
          }, {
            groups: [['服务', '1 项']],
            labels: ['根目录'],
            rootValue: `文档：${root}；设计：${altRoot}；临时：${missing}`,
            confirmText: '确认保存',
          });
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          t.eq('server root path error stays in the dialog', await waitFor(
            page,
            `document.getElementById('settings-confirm-error')?.textContent === '根目录不存在或无法访问：${missing}'`,
            5000,
          ), true);
          const serverErr = await dialogState(page);
          const rowErr = await rootState(page);
          t.eq('server root path error marks row 2 and offers goto 根目录', {
            open: serverErr.open,
            gotoHidden: serverErr.gotoHidden,
            gotoText: serverErr.gotoText,
            pathInvalid: rowErr.rows[2].pathInvalid,
            errors: rowErr.visibleErrors,
          }, {
            open: true,
            gotoHidden: false,
            gotoText: '定位到「根目录」',
            pathInvalid: 'true',
            errors: [['settings-error-root_path_2', `根目录不存在或无法访问：${missing}`]],
          });
          t.eq('failed server save leaves settings.toml untouched', await readSettings(), beforeEmptySave);
          await page.evaluate("document.getElementById('settings-confirm-goto').click()");
          t.eq('goto closes the dialog, opens 服务 and focuses the row path', await waitFor(
            page,
            "document.getElementById('settings-confirm-dialog')?.open === false && document.querySelector('[data-roots-editor]').closest('details').open && document.activeElement === document.querySelector('[name=root_path_2]')",
            2500,
          ), true);

          // Delete rows; the last remaining row keeps its delete button disabled.
          await page.evaluate("document.querySelector('[data-root-row][data-root-id=\"2\"] [data-root-delete]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 2", 2000);
          const afterDelete2 = await rootState(page);
          t.eq('deleting a row leaves the remaining rows deletable', afterDelete2.rows.map((row) => row.deleteDisabled), [false, false]);
          await page.evaluate("document.querySelector('[data-root-row][data-root-id=\"1\"] [data-root-delete]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 1", 2000);
          const oneRow = await rootState(page);
          t.eq('the last row keeps delete disabled', {
            ids: oneRow.rows.map((row) => row.id),
            deleteDisabled: oneRow.rows[0].deleteDisabled,
            deleteLabel: oneRow.rows[0].deleteLabel,
          }, { ids: ['0'], deleteDisabled: true, deleteLabel: '删除根目录 文档' });
          await page.evaluate("document.querySelector('[data-root-row] [data-root-delete]').click()");
          t.eq('clicking a disabled delete keeps the only row', await page.evaluate("document.querySelectorAll('[data-root-row]').length"), 1);
          await page.evaluate("document.querySelector('[data-root-add]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 2", 2000);
          const readded = await rootState(page);
          t.eq('new rows keep monotonically increasing ids after deletions', [readded.rows[1].id, readded.active], ['3', 'root_name_3']);
        } finally {
          await closePage(page);
        }

        // Legacy/empty root forms over the JSON HTTP path: the server is the
        // authority for zero rows, old `root` compatibility and its field map.
        const formsSession = await openRunSession(server);
        const formsClean = formsSession.clean;
        const formsCookie = formsSession.cookie;
        const formsHtml = (await fetchText(formsClean, { headers: { cookie: formsCookie } })).text;
        const baseValues = formValues(formsHtml);
        for (const key of Object.keys(baseValues)) {
          if (key.startsWith('root_name_') || key.startsWith('root_path_')) delete baseValues[key];
        }
        const zero = await postJson(formsClean, formsCookie, { ...baseValues, action: 'save' });
        t.eq('zero root rows are rejected with the group-level root_rows error', [
          zero.status, zero.body?.ok, zero.body?.error, zero.body?.field,
        ], [400, false, '至少保留一个根目录。', 'root_rows']);
        const legacyBad = await postJson(formsClean, formsCookie, {
          ...baseValues, action: 'save', root: join(ctx.fixtureTempDir, 'set-11-missing-legacy'),
        });
        t.eq('legacy root path error maps to root_path_0', [
          legacyBad.status, legacyBad.body?.field, (legacyBad.body?.error || '').includes('根目录不存在或无法访问'),
        ], [400, 'root_path_0', true]);
        // Use a distinct valid directory so the assertion proves the legacy
        // field's path was mapped (not merely that some `default` key exists).
        const legacy = await postJson(formsClean, formsCookie, { ...baseValues, action: 'save', root: altRoot });
        const legacyToml = await readSettings();
        const legacyBlock = (legacyToml.match(/\[roots\]([\s\S]*?)(?:\n\[|$)/) || ['', ''])[1];
        const legacyDefault = (legacyBlock.match(/^"?default"?\s*=\s*"([^"]*)"/m) || [])[1] || null;
        t.eq('legacy single root form saves as the default root', [
          legacy.status, legacy.body?.ok, legacyDefault,
        ], [200, true, altRoot]);
      },
    );

    // ================= B. single-root save-only rename + pending ===========
    await withServer(
      { root: ctx.fixtureRoot, unitName: 'set-11-pending', noSettings: true },
      async (server) => {
        const settingsPath = join(server.configDir, 'instances', 'set-11-pending', 'settings.toml');
        const readSettings = () => readFile(settingsPath, 'utf8').catch(() => '');
        const first = await openRunSession(server);
        let page = await openPage(ctx.browser, first.link);
        try {
          await waitMounted(page);
          await openGroup(page, '服务');
          await setValue(page, '[name="root_name_0"]', '文档');
          await focusOut(page, '[name="root_name_0"]');
          await submit(page, 'save');
          await openDialog(page);
          const renameConfirm = await confirmSummary(page);
          t.eq('single-root rename is a 根目录 item with name：path', {
            desc: renameConfirm.desc,
            labels: renameConfirm.labels,
            rootValue: renameConfirm.rootValue,
          }, {
            desc: '共 1 项配置将写入运行单元配置，确认后立即保存。',
            labels: ['根目录'],
            rootValue: `文档：${root}`,
          });
          await page.evaluate("document.getElementById('settings-confirm-cancel').click()");
          await waitFor(page, "document.getElementById('settings-confirm-dialog')?.open === false", 2000);
          t.eq('cancelling keeps the rename unsaved', (await readSettings()).includes('文档'), false);
          await submit(page, 'save');
          await openDialog(page);
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          t.eq('confirming the rename saves in place with a toast', await waitFor(
            page,
            "document.getElementById('mirador-toast')?.textContent === '保存成功'",
            6000,
          ), true);
          await waitToastGone(page);
          const savedToml = await readSettings();
          t.eq('settings.toml writes the ordered [roots] table without a legacy root key', {
            hasRoots: savedToml.includes('[roots]'),
            hasName: /"?文档"?\s*=/.test(savedToml),
            hasLegacy: /\nroot\s*=/.test(savedToml),
          }, { hasRoots: true, hasName: true, hasLegacy: false });
          t.eq('save-only leaves the running single-root service untouched', (await fetch(`${server.url}/small.txt`)).status, 200);
        } finally {
          await closePage(page);
        }

        // Reopen: the form echoes the saved single root; no pending card exists.
        const second = await openRunSession(server);
        page = await openPage(ctx.browser, second.link);
        try {
          await waitMounted(page);
          const html = await fetchText(second.clean, { headers: { cookie: second.cookie } });
          t.eq('single-root rename has no pending card while the running path row stays', {
            pending: html.text.includes('已保存待重启'),
            savedPath: html.text.includes('settings-saved-root'),
            runningPath: html.text.includes(`id="settings-running-root" title="${root}"`),
            chip: html.text.includes('settings-root-chip'),
            formName: formValues(html.text).root_name_0,
          }, {
            pending: false,
            savedPath: false,
            runningPath: true,
            chip: false,
            formName: '文档',
          });
          await page.evaluate("document.querySelector('[data-roots-editor]').closest('details').open = true");
          await setValue(page, '[name="root_name_0"]', 'default');
          await focusOut(page, '[name="root_name_0"]');
          await submit(page, 'save');
          await openDialog(page);
          t.eq('renaming back opens confirmation with default：path', (await confirmSummary(page)).rootValue, `default：${root}`);
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          await waitFor(page, "document.getElementById('mirador-toast')?.textContent === '保存成功'", 6000);
          await waitToastGone(page);
        } finally {
          await closePage(page);
        }
        const third = await openRunSession(server);
        const finalHtml = (await fetchText(third.clean, { headers: { cookie: third.cookie } })).text;
        t.eq('saving the running name back renders no pending card', finalHtml.includes('已保存待重启'), false);
      },
    );

    // ================= C. multi-root runtime + rename + UI reorder =========
    await withServer(
      {
        roots: [
          { name: '默认', path: ctx.fixtureRoot },
          { name: '文档', path: join(ctx.fixtureRoot, 'second') },
        ],
        unitName: 'set-11-multi',
        noSettings: true,
      },
      async (server) => {
        const settingsPath = join(server.configDir, 'instances', 'set-11-multi', 'settings.toml');
        const readSettings = () => readFile(settingsPath, 'utf8').catch(() => '');
        const session = await openRunSession(server);
        const page = await openPage(ctx.browser, session.link);
        try {
          await waitMounted(page);
          const html = (await fetchText(session.clean, { headers: { cookie: session.cookie } })).text;
          t.eq('multi-root page renders ordered rows and baseline', {
            baseline: rootsBaselineOf(html),
            formNames: [formValues(html).root_name_0, formValues(html).root_name_1],
            formPaths: [formValues(html).root_path_0, formValues(html).root_path_1],
          }, {
            baseline: [{ name: '默认', path: root }, { name: '文档', path: secondRoot }],
            formNames: ['默认', '文档'],
            formPaths: [root, secondRoot],
          });
          t.eq('multi-root runtime card uses one 根目录 label and per-root chips/copy labels', {
            rootLabels: (html.match(/<dt>根目录<\/dt>/g) || []).length,
            blankLabels: (html.match(/<dt aria-hidden="true"><\/dt>/g) || []).length,
            runtimeChips: runningChipsOf(html),
            chips: (html.match(/class="settings-root-chip"/g) || []).length,
            copyLabels: [
              html.includes('aria-label="复制「默认」的根目录路径" title="复制根目录路径"'),
              html.includes('aria-label="复制「文档」的根目录路径" title="复制根目录路径"'),
            ],
            singleCopyLabel: html.includes('aria-label="复制根目录路径" title="复制根目录路径"'),
          }, {
            rootLabels: 1,
            blankLabels: 1,
            runtimeChips: ['默认', '文档'],
            chips: 2,
            copyLabels: [true, true],
            singleCopyLabel: false,
          });
          t.eq('multi-root row paths keep full titles', [
            html.includes(`id="settings-running-root" title="${root}"`),
            html.includes(`id="settings-running-root-1" title="${secondRoot}"`),
          ], [true, true]);
          await openGroup(page, '服务');
          const initial = await rootState(page);
          t.eq('multi-root editor rows follow stored order with deletes enabled', {
            ids: initial.rows.map((row) => row.id),
            names: initial.rows.map((row) => row.nameValue),
            paths: initial.rows.map((row) => row.pathValue),
            deleteDisabled: initial.rows.map((row) => row.deleteDisabled),
            labels: initial.rows.map((row) => row.deleteLabel),
          }, {
            ids: ['0', '1'],
            names: ['默认', '文档'],
            paths: [root, secondRoot],
            deleteDisabled: [false, false],
            labels: ['删除根目录 默认', '删除根目录 文档'],
          });

          // Rename row 1 only: confirmation value order, save, pending.
          await setValue(page, '[name="root_name_1"]', '资料');
          await focusOut(page, '[name="root_name_1"]');
          await submit(page, 'save');
          await openDialog(page);
          const rename = await confirmSummary(page);
          t.eq('multi-row rename confirmation lists name：path in row order', {
            groups: rename.groups,
            labels: rename.labels,
            rootValue: rename.rootValue,
          }, {
            groups: [['服务', '1 项']],
            labels: ['根目录'],
            rootValue: `默认：${root}；资料：${secondRoot}`,
          });
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          await waitFor(page, "document.getElementById('mirador-toast')?.textContent === '保存成功'", 6000);
          await waitToastGone(page);
          const savedToml = await readSettings();
          t.eq('multi-root save writes [roots] in row order', {
            hasRoots: savedToml.includes('[roots]'),
            nameOrder: savedToml.indexOf('默认') !== -1 && savedToml.indexOf('默认') < savedToml.indexOf('资料'),
            hasLegacy: /\nroot\s*=/.test(savedToml),
          }, { hasRoots: true, nameOrder: true, hasLegacy: false });
        } finally {
          await closePage(page);
        }

        // New session after save-only: the form echoes the saved 默认/资料,
        // while the runtime card still reports the live serving roots 默认/文档.
        const second = await openRunSession(server);
        const page2 = await openPage(ctx.browser, second.link);
        try {
          await waitMounted(page2);
          const html = (await fetchText(second.clean, { headers: { cookie: second.cookie } })).text;
          t.eq('rename-only save updates the form while the runtime card keeps the live serving roots', {
            pending: html.includes('已保存待重启'),
            savedCard: html.includes('settings-saved-root'),
            runningChips: runningChipsOf(html),
            runningPaths: [html.includes(`id="settings-running-root" title="${root}"`), html.includes(`id="settings-running-root-1" title="${secondRoot}"`)],
            formNames: [formValues(html).root_name_0, formValues(html).root_name_1],
            formPaths: [formValues(html).root_path_0, formValues(html).root_path_1],
          }, {
            pending: false,
            savedCard: false,
            runningChips: ['默认', '文档'],
            runningPaths: [true, true],
            formNames: ['默认', '资料'],
            formPaths: [root, secondRoot],
          });

          // UI reorder: delete row 0 and append it again at the end.
          await openGroup(page2, '服务');
          await page2.evaluate("document.querySelector('[data-root-row][data-root-id=\"0\"] [data-root-delete]').click()");
          await waitFor(page2, "document.querySelectorAll('[data-root-row]').length === 1", 2000);
          await submit(page2, 'save');
          await openDialog(page2);
          t.eq('deleting a root row is counted as a 根目录 change', (await confirmSummary(page2)).rootValue, `资料：${secondRoot}`);
          await page2.evaluate("document.getElementById('settings-confirm-cancel').click()");
          await waitFor(page2, "document.getElementById('settings-confirm-dialog')?.open === false", 2000);
          await page2.evaluate("document.querySelector('[data-root-add]').click()");
          await waitFor(page2, "document.querySelectorAll('[data-root-row]').length === 2", 2000);
          await setValue(page2, '[name="root_name_2"]', '默认');
          await setValue(page2, '[name="root_path_2"]', root);
          await focusOut(page2, '[name="root_path_2"]');
          const reordered = await rootState(page2);
          t.eq('delete + append reorders the rows and keeps ids monotonic', {
            names: reordered.rows.map((row) => row.nameValue),
            ids: reordered.rows.map((row) => row.id),
            labels: reordered.rows.map((row) => row.deleteLabel),
          }, {
            names: ['资料', '默认'],
            ids: ['1', '2'],
            labels: ['删除根目录 资料', '删除根目录 默认'],
          });
          await submit(page2, 'save');
          await openDialog(page2);
          t.eq('reordered rows appear in 根目录 value in display order', (await confirmSummary(page2)).rootValue, `资料：${secondRoot}；默认：${root}`);
          await page2.evaluate("document.getElementById('settings-confirm-confirm').click()");
          await waitFor(page2, "document.getElementById('mirador-toast')?.textContent === '保存成功'", 6000);
          await waitToastGone(page2);
        } finally {
          await closePage(page2);
        }

        const third = await openRunSession(server);
        const afterReorder = (await fetchText(third.clean, { headers: { cookie: third.cookie } })).text;
        t.eq('reordered save updates the form while the runtime card keeps the live serving order', {
          pending: afterReorder.includes('已保存待重启'),
          savedCard: afterReorder.includes('settings-saved-root'),
          runningChips: runningChipsOf(afterReorder),
          formNames: [formValues(afterReorder).root_name_0, formValues(afterReorder).root_name_1],
          formPaths: [formValues(afterReorder).root_path_0, formValues(afterReorder).root_path_1],
        }, {
          pending: false,
          savedCard: false,
          runningChips: ['默认', '文档'],
          formNames: ['资料', '默认'],
          formPaths: [secondRoot, root],
        });
      },
    );

    // ================= D. save and restart: 1 -> 2 roots ====================
    await withServer(
      { root: ctx.fixtureRoot, unitName: 'set-11-restart', noSettings: true },
      async (server) => {
        const settingsPath = join(server.configDir, 'instances', 'set-11-restart', 'settings.toml');
        const readSettings = () => readFile(settingsPath, 'utf8').catch(() => '');
        const link = newSettingsLink(server);
        const page = await openPage(ctx.browser, link);
        try {
          await waitMounted(page);
          await openGroup(page, '服务');
          await page.evaluate("document.querySelector('[data-root-add]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 2", 2000);
          await setValue(page, '[name="root_name_1"]', 'second');
          await setValue(page, '[name="root_path_1"]', secondRoot);
          await focusOut(page, '[name="root_path_1"]');
          await submit(page, 'restart');
          await openDialog(page);
          const restartConfirm = await confirmSummary(page);
          t.eq('save-and-restart confirmation lists the new root list and restart button copy', {
            confirmText: restartConfirm.confirmText,
            groups: restartConfirm.groups,
            rootValue: restartConfirm.rootValue,
          }, {
            confirmText: '确认保存并重启',
            groups: [['服务', '1 项']],
            rootValue: `default：${root}；second：${secondRoot}`,
          });
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          t.eq('1→2 restart invalidates the old link', await waitFor(
            page,
            "document.querySelector('.settings-session-ended')?.textContent.includes('设置链接已失效')",
            6000,
          ), true);
        } finally {
          await closePage(page);
        }
        t.eq('restarted server answers again', await waitHttp(`${server.url}/`, 10000), true);
        const applied = await waitUntil(async () => {
          const prefixed = await fetch(`${server.url}/default/doc.md`);
          const second = await fetch(`${server.url}/second/notes.md`);
          const old = await fetch(`${server.url}/small.txt`);
          return prefixed.status === 200 && second.status === 200 && old.status === 404;
        }, { timeout: 10000, interval: 120 });
        t.eq('1→2 restart serves both prefixed roots and retires the old unprefixed URL', applied, true);
        const toml = await readSettings();
        const rootsBlock = (toml.match(/\[roots\]([\s\S]*?)(?:\n\[|$)/) || ['', ''])[1];
        const rootEntry = (name) => {
          const match = rootsBlock.match(new RegExp(`^"?${name}"?\\s*=\\s*"([^"]*)"`, 'm'));
          return match ? match[1] : null;
        };
        t.eq('restart persisted two ordered roots under [roots] only', {
          hasRoots: toml.includes('[roots]'),
          order: rootsBlock.indexOf('default') !== -1 && rootsBlock.indexOf('default') < rootsBlock.indexOf('second'),
          defaultPath: rootEntry('default'),
          secondPath: rootEntry('second'),
          hasLegacy: /\nroot\s*=/.test(toml),
        }, {
          hasRoots: true,
          order: true,
          defaultPath: await realpath(ctx.fixtureRoot),
          secondPath: await realpath(secondRoot),
          hasLegacy: false,
        });
        const after = await openRunSession(server);
        const afterHtml = (await fetchText(after.clean, { headers: { cookie: after.cookie } })).text;
        t.eq('restarted multi-root page shows both running roots and no pending restart', {
          pending: afterHtml.includes('已保存待重启'),
          chips: runningChipsOf(afterHtml),
          formNames: [formValues(afterHtml).root_name_0, formValues(afterHtml).root_name_1],
          copyLabels: [
            afterHtml.includes('aria-label="复制「default」的根目录路径" title="复制根目录路径"'),
            afterHtml.includes('aria-label="复制「second」的根目录路径" title="复制根目录路径"'),
          ],
        }, {
          pending: false,
          chips: ['default', 'second'],
          formNames: ['default', 'second'],
          copyLabels: [true, true],
        });
      },
    );

    // ================= E. save and restart: 2 -> 1 roots ====================
    await withServer(
      {
        roots: [
          { name: 'default', path: ctx.fixtureRoot },
          { name: 'second', path: join(ctx.fixtureRoot, 'second') },
        ],
        unitName: 'set-11-back',
        noSettings: true,
      },
      async (server) => {
        const settingsPath = join(server.configDir, 'instances', 'set-11-back', 'settings.toml');
        const readSettings = () => readFile(settingsPath, 'utf8').catch(() => '');
        const link = newSettingsLink(server);
        const page = await openPage(ctx.browser, link);
        try {
          await waitMounted(page);
          await openGroup(page, '服务');
          const initial = await rootState(page);
          t.eq('2-root start renders two rows', initial.rows.map((row) => row.nameValue), ['default', 'second']);
          await page.evaluate("document.querySelector('[data-root-row][data-root-id=\"1\"] [data-root-delete]').click()");
          await waitFor(page, "document.querySelectorAll('[data-root-row]').length === 1", 2000);
          const single = await rootState(page);
          t.eq('deleting the second root leaves one row with delete disabled', {
            names: single.rows.map((row) => row.nameValue),
            deleteDisabled: single.rows[0].deleteDisabled,
          }, { names: ['default'], deleteDisabled: true });
          await submit(page, 'restart');
          await openDialog(page);
          await page.evaluate("document.getElementById('settings-confirm-confirm').click()");
          await waitFor(
            page,
            "document.querySelector('.settings-session-ended')?.textContent.includes('设置链接已失效')",
            6000,
          );
        } finally {
          await closePage(page);
        }
        t.eq('2→1 restarted server answers again', await waitHttp(`${server.url}/`, 10000), true);
        const backToSingle = await waitUntil(async () => (await fetch(`${server.url}/small.txt`)).status === 200, {
          timeout: 10000,
          interval: 120,
        });
        t.eq('2→1 restart restores direct single-root URLs', backToSingle, true);
        const toml = await readSettings();
        t.eq('2→1 restart leaves only the default root in [roots]', {
          hasDefault: /"?default"?\s*=/.test(toml),
          hasSecond: toml.includes('second =') || toml.includes('"second" ='),
          hasLegacy: /\nroot\s*=/.test(toml),
        }, { hasDefault: true, hasSecond: false, hasLegacy: false });
        const after = await openRunSession(server);
        const afterHtml = (await fetchText(after.clean, { headers: { cookie: after.cookie } })).text;
        t.eq('restarted single-root page keeps the path row and no chip or pending card', {
          chip: afterHtml.includes('settings-root-chip'),
          pending: afterHtml.includes('已保存待重启'),
          runningPath: afterHtml.includes(`id="settings-running-root" title="${root}"`),
          formName: formValues(afterHtml).root_name_0,
        }, {
          chip: false,
          pending: false,
          runningPath: true,
          formName: 'default',
        });
      },
    );
  },
};
