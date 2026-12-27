import { withServer } from '../../support/harness.mjs';
import {
  mouseClick,
  mouseMove,
  newGlobalSettingsLink,
  newSettingsLink,
  openPage,
  pressEscape,
  sleep,
  waitFor,
  waitMounted,
} from './_page-helpers.mjs';

const FIELD_KEYS = [
  'host', 'port', 'root',
  'max_preview', 'archive_max_depth',
  'export_max_bytes', 'export_max_pages', 'export_max_depth',
  'archive_max_bytes', 'archive_max_extracted_bytes', 'archive_max_entries',
  'archive_max_entry_bytes', 'archive_cache_bytes',
  'folder_zip_max_bytes', 'format_max_output_bytes', 'format_max_concurrency',
  'tls_cert_path', 'tls_key_path', 'verbose',
].sort();

async function rect(page, selector) {
  return page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  })()`);
}

async function triggerRect(page, key) {
  return rect(page, `[data-help-trigger="${key}"]`);
}

async function panelRect(page, key) {
  return rect(page, `#settings-help-${key}`);
}

async function waitOpen(page, key, timeout = 2500) {
  return waitFor(page, `(() => {
    const panel = document.getElementById('settings-help-${key}');
    const trigger = document.querySelector('[data-help-trigger="${key}"]');
    return Boolean(panel?.classList.contains('is-open') && trigger?.getAttribute('aria-expanded') === 'true');
  })()`, timeout);
}

async function waitClosed(page, key, timeout = 2500) {
  return waitFor(page, `!document.getElementById('settings-help-${key}')?.classList.contains('is-open')`, timeout);
}

async function closeAnyHelp(page) {
  const open = await page.evaluate("document.querySelectorAll('.field-help.is-open').length");
  if (!open) return true;
  await page.evaluate("document.querySelector('.field-help.is-open .field-help__close')?.click()");
  return waitFor(page, "document.querySelectorAll('.field-help.is-open').length === 0", 2000);
}

async function settleScroll(page) {
  await page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  await sleep(80);
}

async function openGroupByTitle(page, title) {
  return page.evaluate(`(() => {
    const group = [...document.querySelectorAll('details.settings-group')]
      .find((item) => item.querySelector('.settings-summary-title')?.textContent === ${JSON.stringify(title)});
    if (!group) return false;
    group.open = true;
    return true;
  })()`);
}

export const set09 = {
  id: 'SET-09',
  title: '设置帮助、折叠与无 JS',
  async run(t, ctx) {
    await withServer({ root: ctx.fixtureRoot, unitName: 'set-09', noSettings: true }, async (server) => {
      const link = newSettingsLink(server);
      const page = await openPage(ctx.browser, link);
      try {
        t.eq('settings island mounts', [await waitMounted(page), await page.evaluate('window.__miradorIslands.errors.length')], [true, 0]);

        // ---------- inventory by structure and key set ----------------------
        const inventory = await page.evaluate(`(() => {
          const triggers = [...document.querySelectorAll('.field-help-trigger')];
          const panels = [...document.querySelectorAll('.field-help')];
          const cards = [...document.querySelectorAll('#settings-plugins .plugin-card')];
          const byKey = {};
          const problems = [];
          for (const trigger of triggers) {
            const key = trigger.dataset.helpTrigger || '';
            if (byKey[key]) problems.push('duplicate:' + key);
            byKey[key] = true;
            const panel = document.getElementById(trigger.getAttribute('aria-controls') || '');
            const title = panel?.querySelector('.field-help__title')?.textContent?.trim() || '';
            const meaning = panel?.querySelector('.field-help__meaning')?.textContent?.trim() || '';
            const dts = [...(panel?.querySelectorAll('.field-help__facts dt') || [])].map((dt) => dt.textContent.trim());
            const dds = [...(panel?.querySelectorAll('.field-help__facts dd') || [])].map((dd) => dd.textContent.trim());
            const emptyNote = [...(panel?.querySelectorAll('.field-help__note') || [])].some((note) => !note.textContent.trim());
            if (!panel || panel.getAttribute('role') !== 'dialog' || !panel.hasAttribute('hidden') || panel.classList.contains('is-open')) problems.push('panel:' + key);
            if (trigger.getAttribute('aria-expanded') !== 'false') problems.push('expanded:' + key);
            if (trigger.getAttribute('aria-haspopup') !== 'dialog') problems.push('haspopup:' + key);
            if (trigger.getAttribute('aria-controls') !== panel?.id || trigger.getAttribute('aria-describedby') !== panel?.id) problems.push('aria:' + key);
            if (!trigger.getAttribute('aria-label')?.startsWith('查看「') || !trigger.getAttribute('aria-label')?.endsWith('」的说明')) problems.push('label:' + key);
            if (!title || !meaning || !dts.includes('默认') || !dts.includes('建议') || dds.some((value) => !value)) problems.push('copy:' + key);
            if (panel?.getAttribute('aria-labelledby') !== (panel?.querySelector('.field-help__title')?.id || '')) problems.push('labelledby:' + key);
            if (emptyNote) problems.push('emptynote:' + key);
          }
          const cardKeys = cards.map((card) => {
            const trigger = card.querySelector('.field-help-trigger');
            return trigger?.dataset.helpTrigger || '';
          }).sort();
          const pluginTriggerKeys = triggers.map((trigger) => trigger.dataset.helpTrigger).filter((key) => key.startsWith('plugin-')).sort();
          return {
            triggerKeys: triggers.map((trigger) => trigger.dataset.helpTrigger).sort(),
            triggerCount: triggers.length,
            panelCount: panels.length,
            problems,
            cardKeys,
            pluginTriggerKeys,
            cards: cards.length,
            hasTlsClearHelp: Boolean(document.getElementById('settings-help-tls_clear')),
            tlsClearCheckbox: Boolean(document.querySelector('[name="tls_clear"]')),
            depHost: (() => {
              const card = cards.find((item) => item.querySelector('.plugin-id')?.textContent === 'ext-export');
              const host = card?.querySelector('.plugin-deps .settings-help[data-tip]');
              return host ? { tip: host.getAttribute('data-tip') || '', role: host.getAttribute('role'), aria: host.getAttribute('aria-label') || '', hasTip: Boolean(host.querySelector('.help-tip')), described: host.getAttribute('aria-describedby') || '' } : null;
            })(),
            hostNote: document.getElementById('settings-help-host')?.textContent || '',
            portCopy: document.getElementById('settings-help-port')?.textContent || '',
            archiveCopy: document.getElementById('settings-help-archive_max_bytes')?.textContent || '',
            removedSearchHelp: ['no_search', 'search_scan_files', 'search_scan_time_ms', 'search_max_groups', 'search_max_hits', 'search_hits_per_file'].filter((key) => document.getElementById('settings-help-' + key) || document.querySelector('[data-help-trigger="' + key + '"]')),
            tlsCopy: document.getElementById('settings-help-tls_cert_path')?.textContent || '',
            noDuplicateHelpInFieldTitles: [...document.querySelectorAll('.settings-field > span, .settings-check > span')].every((span) => {
              const clone = span.cloneNode(true);
              clone.querySelectorAll('.field-help-trigger').forEach((node) => node.remove());
              return (clone.textContent || '').length < 80;
            }),
          };
        })()`);
        t.eq('every help trigger and panel pair is well formed', inventory.problems, []);
        t.eq('trigger count matches panel count', [inventory.triggerCount, inventory.panelCount], [inventory.triggerCount, inventory.triggerCount]);
        t.eq('trigger keys are the field keys plus every plugin card key', inventory.triggerKeys, [...FIELD_KEYS, ...inventory.cardKeys].sort());
        t.eq('field help keys cover the 19 remaining fields', FIELD_KEYS.length, 19);
        t.eq('plugin help is keyed by cards, not a fixed count', [inventory.cardKeys.length, inventory.pluginTriggerKeys.length, inventory.cards], [inventory.cards, inventory.cards, inventory.cards]);
        t.eq('removed search help triggers and panels are absent', inventory.removedSearchHelp, []);
        t.eq('unconfigured TLS has no tls_clear help or checkbox', [inventory.hasTlsClearHelp, inventory.tlsClearCheckbox], [false, false]);
        t.eq('dependency tooltip is a real DOM bubble linked by ARIA', [Boolean(inventory.depHost), inventory.depHost?.role, inventory.depHost?.hasTip, inventory.depHost?.described.startsWith('help-tip-')], [true, 'note', true, true]);
        t.includes('dependency tooltip names markdown rendering', inventory.depHost?.tip || '', 'Markdown 渲染');
        t.includes('dependency tooltip names HTML handling', inventory.depHost?.tip || '', 'HTML 文件处理');
        t.includes('host help carries the exposure consequence', inventory.hostNote, '局域网设备可读取整个根目录（含隐藏文件与 .git）');
        t.includes('port help states its default', inventory.portCopy, '8000');
        t.includes('archive help keeps the 2 GB advice', inventory.archiveCopy, '可提高到 2 GB');
        t.includes('TLS help keeps pairing guidance', inventory.tlsCopy, '只填证书或私钥任一项会校验失败');
        t.eq('field titles do not duplicate long help copy', inventory.noDuplicateHelpInFieldTitles, true);

        // ---------- dependency tooltip hover + Escape -----------------------
        await openGroupByTitle(page, '插件与能力');
        await page.evaluate(`(() => {
          const plugins = document.getElementById('settings-plugins');
          const group = [...plugins.querySelectorAll('details.plugin-group')].find((g) => g.querySelector('.plugin-group-title')?.textContent === '内容与预览');
          group.open = true;
        })()`);
        await page.evaluate(`(() => {
          const card = [...document.querySelectorAll('.plugin-card')].find((item) => item.querySelector('.plugin-id')?.textContent === 'ext-export');
          const host = card.querySelector('.plugin-deps .settings-help');
          host.scrollIntoView({ block: 'center' });
        })()`);
        await settleScroll(page);
        const depRect = await page.evaluate(`(() => {
          const card = [...document.querySelectorAll('.plugin-card')].find((item) => item.querySelector('.plugin-id')?.textContent === 'ext-export');
          const host = card.querySelector('.plugin-deps .settings-help');
          const r = host.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`);
        await mouseMove(page, depRect.x, depRect.y);
        t.eq('dependency tooltip opens on hover', await waitFor(page, `(() => {
          const card = [...document.querySelectorAll('.plugin-card')].find((item) => item.querySelector('.plugin-id')?.textContent === 'ext-export');
          const host = card.querySelector('.plugin-deps .settings-help');
          const tip = host.querySelector('.help-tip');
          return host.classList.contains('is-open') && tip && getComputedStyle(tip).visibility === 'visible';
        })()`, 2500), true);
        const tipText = await page.evaluate(`(() => {
          const card = [...document.querySelectorAll('.plugin-card')].find((item) => item.querySelector('.plugin-id')?.textContent === 'ext-export');
          return card.querySelector('.plugin-deps .help-tip')?.textContent || '';
        })()`);
        t.includes('dependency tooltip renders real selectable text', tipText, 'Markdown 渲染');
        await pressEscape(page);
        t.eq('Escape dismisses the dependency tooltip', await waitFor(page, `(() => {
          const card = [...document.querySelectorAll('.plugin-card')].find((item) => item.querySelector('.plugin-id')?.textContent === 'ext-export');
          return !card.querySelector('.plugin-deps .settings-help').classList.contains('is-open');
        })()`, 2000), true);
        t.eq('dismissing the tooltip does not open a field help layer', await page.evaluate("document.querySelectorAll('.field-help.is-open').length"), 0);
        await page.evaluate("window.scrollTo(0, 0)");

        // ---------- desktop hover: placement, move-into, 170ms grace --------
        await openGroupByTitle(page, '服务');
        await page.evaluate(`document.querySelector('[data-help-trigger="host"]').scrollIntoView({ block: 'center' }); window.scrollBy(0, -120);`);
        await settleScroll(page);
        await mouseMove(page, 5, 5);
        const hostTrigger = await triggerRect(page, 'host');
        await mouseMove(page, hostTrigger.x + hostTrigger.width / 2, hostTrigger.y + hostTrigger.height / 2);
        t.eq('hover opens the host help panel', await waitOpen(page, 'host'), true);
        const hoverLayout = await page.evaluate(`(() => {
          const panel = document.getElementById('settings-help-host');
          const trigger = document.querySelector('[data-help-trigger="host"]');
          const control = trigger.closest('.settings-field').querySelector('select, input:not([type=hidden]), .settings-size-field');
          const p = panel.getBoundingClientRect();
          const c = control.getBoundingClientRect();
          return { cls: panel.className, p: { left: p.left, top: p.top, right: p.right, bottom: p.bottom }, c: { bottom: c.bottom }, vw: innerWidth, vh: innerHeight };
        })()`);
        t.eq('floating panel sits below the field control and within the viewport', [
          hoverLayout.cls.includes('is-floating'),
          hoverLayout.cls.includes('is-below'),
          hoverLayout.p.top >= hoverLayout.c.bottom + 8,
          hoverLayout.p.left >= 0 && hoverLayout.p.right <= hoverLayout.vw && hoverLayout.p.bottom <= hoverLayout.vh,
        ], [true, true, true, true]);
        const hostPanel = await panelRect(page, 'host');
        await mouseMove(page, hostPanel.x + hostPanel.width / 2, hostPanel.y + hostPanel.height / 2);
        await sleep(260);
        t.eq('pointer can move into the panel and keep it open', await page.evaluate("document.getElementById('settings-help-host').classList.contains('is-open')"), true);
        await page.evaluate(`(() => {
          window.__helpTiming = {};
          const panel = document.getElementById('settings-help-host');
          panel.addEventListener('mouseleave', () => { window.__helpTiming.leave = performance.now(); }, { once: true });
          new MutationObserver(() => {
            if (!panel.classList.contains('is-open') && !window.__helpTiming.closed) window.__helpTiming.closed = performance.now();
          }).observe(panel, { attributes: true, attributeFilter: ['class'] });
        })()`);
        await mouseMove(page, 8, 8);
        t.eq('leaving both trigger and panel closes after the grace delay', await waitFor(page, 'window.__helpTiming?.closed', 2000), true);
        const grace = await page.evaluate('window.__helpTiming.closed - window.__helpTiming.leave');
        t.eq('help hide delay is about 170ms, not immediate', grace >= 140 && grace <= 700, true, `${Math.round(grace)}ms`);

        // ---------- click pins; outside click closes -------------------------
        await mouseMove(page, hostTrigger.x + hostTrigger.width / 2, hostTrigger.y + hostTrigger.height / 2);
        await waitOpen(page, 'host');
        await mouseClick(page, hostTrigger.x + hostTrigger.width / 2, hostTrigger.y + hostTrigger.height / 2);
        await mouseMove(page, 8, 8);
        await sleep(260);
        t.eq('clicking the trigger pins the panel against hover-out', await page.evaluate("document.getElementById('settings-help-host').classList.contains('is-open') && document.querySelector('[data-help-trigger=host]').getAttribute('aria-expanded') === 'true'"), true);
        await mouseClick(page, 8, 8);
        t.eq('outside click dismisses the pinned panel', await waitClosed(page, 'host'), true);

        // ---------- keyboard focus, Tab into control, Escape focus return ----
        await mouseMove(page, 5, 5);
        await page.evaluate("document.querySelector('[data-help-trigger=\"port\"]').focus()");
        t.eq('keyboard focus opens the port help panel', await waitOpen(page, 'port'), true);
        await pressEscape(page);
        t.eq('Escape closes and returns focus to the trigger', [await waitClosed(page, 'port'), await page.evaluate("document.activeElement === document.querySelector('[data-help-trigger=port]')")], [true, true]);
        await page.evaluate("document.querySelector('[data-help-trigger=\"host\"]').focus()");
        await waitOpen(page, 'host');
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await waitFor(page, "document.activeElement === document.querySelector('[name=host]')", 2000);
        await sleep(240);
        t.eq('tabbing from trigger into the field control keeps help open', await page.evaluate("document.getElementById('settings-help-host').classList.contains('is-open')"), true);
        await page.evaluate("document.querySelector('summary.settings-summary').focus()");
        t.eq('focus leaving the whole field closes after the grace delay', await waitClosed(page, 'host'), true);
        await page.evaluate("window.scrollTo(0, 0)");

        // ---------- single open, close button, details, scroll, resize ------
        await closeAnyHelp(page);
        await page.evaluate('window.scrollTo(0, 0)');
        let hostTriggerNow = await triggerRect(page, 'host');
        await mouseClick(page, hostTriggerNow.x + hostTriggerNow.width / 2, hostTriggerNow.y + hostTriggerNow.height / 2);
        await waitOpen(page, 'host');
        // The host floating panel can cover the next field's trigger depending
        // on platform font metrics. Keep this assertion about single-open
        // behavior and trigger the second panel through the DOM click handler;
        // pointer opening is covered by the hover/pin/outside-click cases above.
        await page.evaluate("document.querySelector('[data-help-trigger=\"port\"]').click()");
        t.eq('opening another help closes the previous one', await waitFor(page, "document.querySelectorAll('.field-help.is-open').length === 1 && document.getElementById('settings-help-port').classList.contains('is-open') && !document.getElementById('settings-help-host').classList.contains('is-open')", 2500), true);
        await page.evaluate("document.querySelector('#settings-help-port .field-help__close').click()");
        t.eq('close button dismisses the panel and returns focus', [await waitClosed(page, 'port'), await page.evaluate("document.activeElement === document.querySelector('[data-help-trigger=port]')")], [true, true]);
        hostTriggerNow = await triggerRect(page, 'host');
        await mouseClick(page, hostTriggerNow.x + hostTriggerNow.width / 2, hostTriggerNow.y + hostTriggerNow.height / 2);
        await waitOpen(page, 'host');
        await page.evaluate(`[...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '服务').open = false`);
        t.eq('collapsing the field group closes its help panel', await waitClosed(page, 'host'), true);
        await openGroupByTitle(page, '服务');
        hostTriggerNow = await triggerRect(page, 'host');
        await mouseClick(page, hostTriggerNow.x + hostTriggerNow.width / 2, hostTriggerNow.y + hostTriggerNow.height / 2);
        await waitOpen(page, 'host');
        await page.evaluate('window.scrollBy(0, 80)');
        t.eq('scrolling dismisses a floating panel', await waitClosed(page, 'host'), true);
        await page.evaluate('window.scrollTo(0, 0)');
        hostTriggerNow = await triggerRect(page, 'host');
        await mouseClick(page, hostTriggerNow.x + hostTriggerNow.width / 2, hostTriggerNow.y + hostTriggerNow.height / 2);
        await waitOpen(page, 'host');
        await page.setViewport(1300, 800);
        t.eq('resizing dismisses a floating panel', await waitClosed(page, 'host'), true);
        await page.setViewport(1440, 900);

        // ---------- flip above near the viewport bottom ---------------------
        await openGroupByTitle(page, 'TLS 与诊断');
        await page.setViewport(1440, 520);
        await page.evaluate(`(() => {
          const trigger = document.querySelector('[data-help-trigger="verbose"]');
          trigger.scrollIntoView({ block: 'end' });
        })()`);
        await page.evaluate("window.scrollBy(0, 80)");
        await settleScroll(page);
        const verboseTrigger = await triggerRect(page, 'verbose');
        await mouseMove(page, verboseTrigger.x + verboseTrigger.width / 2, verboseTrigger.y + verboseTrigger.height / 2);
        await waitOpen(page, 'verbose');
        const flip = await page.evaluate(`(() => {
          const panel = document.getElementById('settings-help-verbose');
          const trigger = document.querySelector('[data-help-trigger="verbose"]');
          const control = trigger.closest('.settings-check');
          const p = panel.getBoundingClientRect();
          return { cls: panel.className, top: p.top, bottom: p.bottom, triggerTop: trigger.getBoundingClientRect().top, controlBottom: control.getBoundingClientRect().bottom, vh: innerHeight, vw: innerWidth, left: p.left, right: p.right };
        })()`);
        t.eq('help flips above when there is not enough room below', [flip.cls.includes('is-above'), flip.bottom <= flip.triggerTop + 1, flip.top >= 0, flip.left >= 0 && flip.right <= flip.vw, flip.bottom <= flip.vh], [true, true, true, true, true]);
        await closeAnyHelp(page);
        await page.setViewport(1440, 900);
        await page.evaluate('window.scrollTo(0, 0)');

        // ---------- narrow screens expand inline ----------------------------
        await page.setViewport(390, 844);
        await openGroupByTitle(page, '服务');
        await page.evaluate("document.querySelector('[data-help-trigger=\"host\"]').scrollIntoView({ block: 'center' })");
        await settleScroll(page);
        const narrowTrigger = await triggerRect(page, 'host');
        await mouseMove(page, narrowTrigger.x + narrowTrigger.width / 2, narrowTrigger.y + narrowTrigger.height / 2);
        await sleep(180);
        t.eq('hover does not open help on narrow screens', await page.evaluate("document.getElementById('settings-help-host').classList.contains('is-open')"), false);
        await mouseClick(page, narrowTrigger.x + narrowTrigger.width / 2, narrowTrigger.y + narrowTrigger.height / 2);
        t.eq('click opens an inline panel on narrow screens', await waitOpen(page, 'host'), true);
        const narrow = await page.evaluate(`(() => {
          const panel = document.getElementById('settings-help-host');
          const p = panel.getBoundingClientRect();
          const trigger = document.querySelector('[data-help-trigger="host"]');
          return {
            classes: panel.className,
            position: getComputedStyle(panel).position,
            left: p.left, right: p.right, width: p.width, vw: innerWidth,
            docWidth: document.documentElement.scrollWidth,
          };
        })()`);
        t.eq('narrow panel is inline, not fixed, and fits the viewport', [
          narrow.classes.includes('is-inline'), !narrow.classes.includes('is-floating'), narrow.position !== 'fixed',
          narrow.left >= 0 && narrow.right <= narrow.vw + 1, narrow.width > 0, narrow.docWidth <= narrow.vw,
        ], [true, true, true, true, true, true]);
        const narrowPort = await triggerRect(page, 'port');
        await mouseClick(page, narrowPort.x + narrowPort.width / 2, narrowPort.y + narrowPort.height / 2);
        t.eq('narrow screens keep only one inline panel open', await waitFor(page, "document.querySelectorAll('.field-help.is-open').length === 1 && document.getElementById('settings-help-port').classList.contains('is-open')", 2000), true);
        await pressEscape(page);
        t.eq('Escape closes the inline panel', await page.evaluate("document.querySelectorAll('.field-help.is-open').length === 0"), true);
        await page.setViewport(1440, 900);
        await page.evaluate('window.scrollTo(0, 0)');
      } finally {
        await page.close();
      }

      // ---------- no JS: native details remain, inline help is still hidden --
      const nojsLink = newSettingsLink(server);
      const nojs = await ctx.browser.openPage();
      try {
        await nojs.setViewport(1440, 900);
        await nojs.send('Emulation.setScriptExecutionDisabled', { value: true });
        await nojs.goto(nojsLink);
        const nojsState = await nojs.evaluate(`(() => {
          const service = [...document.querySelectorAll('details.settings-group')].find((d) => d.querySelector('.settings-summary-title')?.textContent === '服务');
          service.querySelector('summary').click();
          const triggers = [...document.querySelectorAll('.field-help-trigger')];
          const panels = [...document.querySelectorAll('.field-help')];
          return {
            className: document.documentElement.className,
            serviceOpen: service.open,
            triggerCount: triggers.length,
            triggerDisplay: [...new Set(triggers.map((el) => getComputedStyle(el).display))],
            panelCount: panels.length,
            hiddenCount: panels.filter((el) => el.hasAttribute('hidden')).length,
            displayed: panels.filter((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0).length,
            openCount: document.querySelectorAll('.field-help.is-open').length,
          };
        })()`);
        t.eq('no-JS keeps native details working', [nojsState.className, nojsState.serviceOpen], ['no-js settings-standalone-html', true]);
        t.eq('no-JS hides all help triggers via the no-js stylesheet', [nojsState.triggerCount > 0, nojsState.triggerDisplay], [true, ['none']]);
        t.eq('observed boundary: no-JS panels stay hidden, so inline help is not visible', [nojsState.panelCount > 0, nojsState.hiddenCount, nojsState.displayed], [true, nojsState.panelCount, 0]);
      } finally {
        await nojs.close();
      }

      // ---------- global page help subset and interaction -------------------
      const globalLink = newGlobalSettingsLink(server);
      const globalPage = await openPage(ctx.browser, globalLink);
      try {
        await waitMounted(globalPage);
        const globalHelp = await globalPage.evaluate(`(() => {
          const triggers = [...document.querySelectorAll('.field-help-trigger')];
          const keys = triggers.map((t) => t.dataset.helpTrigger).sort();
          const bad = triggers.filter((trigger) => {
            const panel = document.getElementById(trigger.getAttribute('aria-controls') || '');
            return !panel || panel.getAttribute('role') !== 'dialog' || !panel.hasAttribute('hidden')
              || !panel.querySelector('.field-help__title')?.textContent?.trim()
              || !panel.querySelector('.field-help__meaning')?.textContent?.trim()
              || ![...panel.querySelectorAll('.field-help__facts dt')].some((dt) => dt.textContent === '默认');
          }).map((t) => t.dataset.helpTrigger);
          return {
            keys,
            bad,
            panels: document.querySelectorAll('.field-help').length,
            triggers: triggers.length,
            pluginCards: document.querySelectorAll('.plugin-card').length,
            hasTls: Boolean(document.querySelector('[name="tls_cert_path"]')),
          };
        })()`);
        t.eq('global page help is limited to the upload limit', globalHelp.keys, ['format_max_upload_bytes']);
        t.eq('global help pairs are well formed without plugin or TLS cards', [globalHelp.bad, globalHelp.triggers, globalHelp.panels, globalHelp.pluginCards, globalHelp.hasTls], [[], 1, 1, 0, false]);
        await globalPage.evaluate("document.querySelector('[data-help-trigger=\"format_max_upload_bytes\"]').scrollIntoView({ block: 'center' })");
        const uploadTrigger = await triggerRect(globalPage, 'format_max_upload_bytes');
        await mouseClick(globalPage, uploadTrigger.x + uploadTrigger.width / 2, uploadTrigger.y + uploadTrigger.height / 2);
        t.eq('global upload help opens on click without being clipped', await waitFor(globalPage, `(() => {
          const panel = document.getElementById('settings-help-format_max_upload_bytes');
          if (!panel?.classList.contains('is-open')) return false;
          const p = panel.getBoundingClientRect();
          return p.left >= 0 && p.top >= 0 && p.right <= innerWidth && p.bottom <= innerHeight;
        })()`, 2500), true);
        await pressEscape(globalPage);
        t.eq('Escape closes the global upload help', await waitFor(globalPage, "document.querySelectorAll('.field-help.is-open').length === 0", 2000), true);
      } finally {
        await globalPage.close();
      }
    });
  },
};
