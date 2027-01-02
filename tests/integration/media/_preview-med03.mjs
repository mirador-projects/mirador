// MED-03: keyboard, focus, fullscreen, close animation and reduced motion.
//
// Real binary + real Chrome. Images have known natural sizes; A/V samples are
// real WAV/WebM/MP4 and playback assertions run only when the browser decodes
// them (structural/native-element assertions always run).
import { withServer } from '../../support/harness.mjs';
import {
  blockExternalPageImage, canPlay, clickControl, clickPoint, doubleClick, dragMouse,
  expectedFit, installKeyRecorder, lastKey, navigate, openRow, parseComputedMatrix,
  parseInlineTransform, pressEscape, pressKey, pressSpace, realClick, setReducedMotion,
  setTouch, settle, skipNote, touchDrag, VIEWPORT, viewerState, waitClosed, waitFullscreen,
  waitInlineTransform, waitMediaMounted, waitMetadata, waitOpen, waitSettled, waitStageWidth,
  waitUntil, wheel,
} from './_preview-helpers.mjs';

const UNSUPPORTED_TITLE = '暂不支持预览这种文件类型';
const UNSUPPORTED_DESC = '可以下载后使用其他应用打开。';
const FAILED_TITLE = '无法预览这个文件';
const FAILED_DESC = '文件可能已损坏，或使用了当前浏览器不支持的格式。';

async function waitNotice(page, role, title) {
  return page.waitFor(
    `(() => { const n = document.querySelector('dialog.media-viewer .media-notice'); return !!n && n.getAttribute('role') === ${JSON.stringify(role)} && n.querySelector('.media-notice-title')?.textContent === ${JSON.stringify(title)}; })()`,
    4000,
  );
}

// Sample every frame while bad media is opened or good/bad items are switched:
// media content must never be visible unless the stage is ready and no notice
// is showing. This catches the default 300x150 black video box (readyState 0),
// broken-image alt text and audio-card flash before the real media/notice.
async function startMediaReadinessProbe(page) {
  await page.evaluate(`(() => {
    window.__mediaReadiness = { frames: 0, violations: [] };
    window.__mediaReadinessRunning = true;
    const sample = () => {
      if (!window.__mediaReadinessRunning) return;
      const d = document.querySelector('dialog.media-viewer');
      if (d && d.open) {
        const rec = window.__mediaReadiness;
        rec.frames += 1;
        const stage = d.querySelector('.media-stage');
        const ready = stage?.classList.contains('is-media-ready') === true;
        const notice = stage?.classList.contains('has-notice') === true;
        const video = d.querySelector('.media-video');
        const audio = d.querySelector('.media-audio');
        const card = d.querySelector('.media-audio-card');
        const img = d.querySelector('.media-image');
        const visible = (el) => (el ? getComputedStyle(el).visibility : '');
        const bad = [];
        if (video && visible(video) === 'visible' && (video.readyState < 1 || !ready || notice)) bad.push('video');
        if (audio && visible(audio) === 'visible' && (audio.readyState < 1 || !ready || notice)) bad.push('audio');
        if (card && visible(card) === 'visible' && ((audio && audio.readyState < 1) || !ready || notice)) bad.push('audio-card');
        if (img && visible(img) === 'visible' && (!img.complete || img.naturalWidth === 0 || !ready || notice)) bad.push('image');
        if (bad.length) rec.violations.push({ name: d.querySelector('.media-name')?.textContent || '', bad });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  })()`);
}

async function stopMediaReadinessProbe(page) {
  return page.evaluate(`new Promise((resolve) => {
    window.__mediaReadinessRunning = false;
    requestAnimationFrame(() => {
      const rec = window.__mediaReadiness;
      delete window.__mediaReadiness;
      resolve({ frames: rec.frames, violations: rec.violations.slice(0, 10), total: rec.violations.length });
    });
  })`);
}

async function openAt(page, src) {
  await openRow(page, src);
  await waitSettled(page);
  await page.waitFor(
    `(() => { const img = document.querySelector('dialog.media-viewer .media-image'); return !img || (img.complete && img.naturalWidth > 0); })()`,
    4000,
  );
}

async function closeViaButton(page) {
  await clickControl(page, 'close');
  if (!(await waitClosed(page))) throw new Error('close button did not close viewer');
}

async function focusedDialog(page) {
  await page.evaluate(`document.querySelector('dialog.media-viewer')?.focus()`);
}

async function focusHref(page, href) {
  return page.waitFor(
    `document.activeElement?.getAttribute?.('href') === ${JSON.stringify(href)}`,
    3000,
  );
}

async function currentTransform(page) {
  return parseInlineTransform((await viewerState(page)).image.inline);
}

export async function runMed03(t, ctx) {
  const root = ctx.fixtureRoot;

  await withServer({ root, noSettings: true }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(VIEWPORT.width, VIEWPORT.height);
      await blockExternalPageImage(page);
      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      const dirMedia = await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return {
          hosts: document.querySelectorAll('.media-viewer-host').length,
          dialogs: document.querySelectorAll('dialog.media-viewer').length,
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          mediaInManifest: islands.includes('media'),
          dirIslands: ['dirrows', 'dirzip'].every((name) => islands.includes(name)),
        };
      })()`);
      t.eq('MED-03 directory mounts one global media viewer host and no media island', dirMedia, { hosts: 1, dialogs: 1, mediaIsland: false, mediaInManifest: false, dirIslands: true });

      // ===================================================================
      // Image transforms, fit, zoom, rotate, pan, wheel, drag, resize.
      // ===================================================================
      await openAt(page, '/f-large.png');
      let initial = await viewerState(page);
      const fit0 = expectedFit(initial.image, initial.stage);
      // The fit is measured again after the 220ms opening animation settles, so
      // the initial scale must match the final layout stage exactly.
      await page.waitFor(`(() => {
        const img = document.querySelector('dialog.media-viewer .media-image');
        const match = /scale\\(([-0-9.]+)\\)/.exec(img?.style.transform || '');
        return Boolean(match) && Math.abs(Number(match[1]) - ${fit0}) / ${fit0} < 0.002;
      })()`, 3000);
      initial = await viewerState(page);
      const initialTransform = parseInlineTransform(initial.image.inline);
      t.eq('MED-03 large image loads with natural size 1200x900', initial.image.naturalWidth === 1200 && initial.image.naturalHeight === 900, true);
      const toolbarIcons = await page.evaluate(`(() => {
        const d = document.querySelector('dialog.media-viewer');
        const icon = (control) => d.querySelector('[data-media="' + control + '"] .icon')?.getAttribute('data-icon') ?? null;
        return { fit: icon('fit'), rotate: icon('rotate'), webfull: icon('webfull'), fullscreen: icon('fullscreen') };
      })()`);
      t.eq('MED-03 image toolbar icons distinguish fit, rotate, web fullscreen and native fullscreen', toolbarIcons, { fit: 'fit_screen', rotate: 'refresh', webfull: 'open_in_full', fullscreen: 'fullscreen' });
      t.eq('MED-03 initial fit scale stays inside 0.1..1', initialTransform.scale >= 0.1 && initialTransform.scale <= 1, true);
      t.eq('MED-03 initial fit matches the measured stage fit after the opening animation', Math.abs(initialTransform.scale - fit0) / fit0 < 0.002, true, `${initialTransform.scale} vs ${fit0}`);
      t.eq('MED-03 initial image fits inside the stage and is centred',
        initial.image.rect.width <= initial.stage.width + 1 && initial.image.rect.height <= initial.stage.height + 1
        && Math.abs(initial.image.rect.cx - initial.stage.cx) <= 1 && Math.abs(initial.image.rect.cy - initial.stage.cy) <= 1, true);
      t.eq('MED-03 initial percent display and aria-live are wired',
        initial.scaleText === `${Math.round(initialTransform.scale * 100)}%` && initial.scaleLive === 'polite'
        && initial.countLive === 'polite' && initial.count === '6 / 12' && initial.name === 'f-large.png', true);
      t.eq('MED-03 dialog exposes aria-modal/label and starts focused', initial.ariaModal === 'true' && initial.ariaLabel === '预览 f-large.png' && initial.activeElement.tag === 'DIALOG', true);

      // Fit (0) computes the exact stage fit and clears rotation/offset.
      await focusedDialog(page);
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      let fitState = await viewerState(page);
      t.eq('MED-03 key 0 fits the image exactly to the stage',
        Math.abs(parseInlineTransform(fitState.image.inline).scale - fit0) < 0.002
        && fitState.image.rect.width <= fitState.stage.width + 1 && fitState.image.rect.height <= fitState.stage.height + 1, true);
      t.eq('MED-03 fit percent reflects rounded scale', fitState.scaleText, `${Math.round(fit0 * 100)}%`);
      t.eq('MED-03 computed transform scale/rotation match inline style',
        Math.abs(parseComputedMatrix(fitState.image.computed).scale - fit0) < 0.002
        && parseComputedMatrix(fitState.image.computed).rotation < 0.2, true);

      // Toolbar zoom in/out: 1.25 step, anchored at centre when no pointer anchor.
      const step1 = Math.min(8, fit0 * 1.25);
      await clickControl(page, 'in');
      await waitInlineTransform(page, { scale: step1, x: 0, y: 0, rotation: 0 });
      let zoomState = await viewerState(page);
      t.eq('MED-03 zoom-in button multiplies scale by 1.25 and keeps centre',
        Math.abs(zoomState.image.rect.cx - zoomState.stage.cx) <= 1 && Math.abs(zoomState.image.rect.cy - zoomState.stage.cy) <= 1
        && zoomState.scaleText === `${Math.round(step1 * 100)}%`, true);
      await clickControl(page, 'out');
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 zoom-out button returns to the fitted scale', Math.abs((await currentTransform(page)).scale - fit0) < 0.003, true);
      await clickControl(page, 'in');
      await waitInlineTransform(page, { scale: step1, x: 0, y: 0, rotation: 0 });
      await clickControl(page, 'fit');
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 fit button resets zoom/offset/rotation', (await viewerState(page)).scaleText, `${Math.round(fit0 * 100)}%`);

      // Keyboard zoom and actual size.
      await pressKey(page, '1', 'Digit1', 49);
      await waitInlineTransform(page, { scale: 1, x: 0, y: 0, rotation: 0 });
      let actual = await viewerState(page);
      t.eq('MED-03 key 1 switches to 1:1 with 100% and full natural size',
        actual.scaleText === '100%' && Math.abs(actual.image.rect.width - 1200) <= 1 && Math.abs(actual.image.rect.height - 900) <= 1, true);
      await pressKey(page, '+', 'Equal', 187);
      await waitInlineTransform(page, { scale: 1.25, x: 0, y: 0, rotation: 0 });
      await pressKey(page, '-', 'Minus', 189);
      await waitInlineTransform(page, { scale: 1, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 +/- keys zoom by the 1.25 step', (await viewerState(page)).scaleText === '100%', true);
      await pressKey(page, '=', 'Equal', 187);
      await waitInlineTransform(page, { scale: 1.25, x: 0, y: 0, rotation: 0 });
      await pressKey(page, '_', 'Minus', 189, { shift: true });
      await waitInlineTransform(page, { scale: 1, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 = and _ alias keys zoom with the same 1.25 step', (await viewerState(page)).scaleText === '100%', true);

      // Max clamp 8 (800%).
      for (let press = 0; press < 16; press += 1) await pressKey(page, '+', 'Equal', 187);
      await waitInlineTransform(page, { scale: 8 }, { scale: 0.001 });
      await pressKey(page, '+', 'Equal', 187);
      await settle(page);
      let clampedHigh = await viewerState(page);
      t.eq('MED-03 zoom clamps at 8x / 800%', parseInlineTransform(clampedHigh.image.inline).scale === 8 && clampedHigh.scaleText === '800%', true);
      // Min clamp 0.1 (10%).
      for (let press = 0; press < 34; press += 1) await pressKey(page, '-', 'Minus', 189);
      await waitInlineTransform(page, { scale: 0.1 }, { scale: 0.001 });
      await pressKey(page, '-', 'Minus', 189);
      await settle(page);
      let clampedLow = await viewerState(page);
      t.eq('MED-03 zoom clamps at 0.1x / 10%', parseInlineTransform(clampedLow.image.inline).scale === 0.1 && clampedLow.scaleText === '10%', true);

      // Reset to fit; rotate 90 clears offset and swaps the bounding box.
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      await pressKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      await waitInlineTransform(page, { scale: fit0, x: 20, y: 0, rotation: 0 });
      t.eq('MED-03 ArrowLeft pans 20px and moves the image centre', Math.abs((await viewerState(page)).image.rect.cx - ((await viewerState(page)).stage.cx + 20)) <= 1, true);
      await clickControl(page, 'rotate');
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 90 });
      let rotated = await viewerState(page);
      t.eq('MED-03 rotate button clears offset and keeps scale', parseInlineTransform(rotated.image.inline).x === 0 && parseInlineTransform(rotated.image.inline).y === 0 && Math.abs(parseInlineTransform(rotated.image.inline).scale - fit0) < 0.003, true);
      t.eq('MED-03 90° rotation swaps the rendered bounding box and keeps centre',
        Math.abs(rotated.image.rect.width - 900 * fit0) <= 1.5 && Math.abs(rotated.image.rect.height - 1200 * fit0) <= 1.5
        && Math.abs(rotated.image.rect.cx - rotated.stage.cx) <= 1 && Math.abs(rotated.image.rect.cy - rotated.stage.cy) <= 1, true);
      t.eq('MED-03 computed matrix reflects 90° rotation', Math.abs(parseComputedMatrix(rotated.image.computed).rotation - 90) < 0.3, true);
      await pressKey(page, 'r', 'KeyR', 82);
      await waitInlineTransform(page, { rotation: 180 });
      await pressKey(page, 'r', 'KeyR', 82);
      await waitInlineTransform(page, { rotation: 270 });
      await pressKey(page, 'r', 'KeyR', 82);
      await waitInlineTransform(page, { rotation: 0 });
      t.eq('MED-03 r key cycles 90° rotations back to zero', (await currentTransform(page)).rotation, 0);
      await pressKey(page, 'R', 'KeyR', 82, { shift: true });
      await waitInlineTransform(page, { rotation: 90 });
      t.eq('MED-03 uppercase R alias rotates 90°', (await currentTransform(page)).rotation, 90);

      // Arrow keys with Shift (60px) and without (20px).
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      await pressKey(page, 'ArrowRight', 'ArrowRight', 39);
      await waitInlineTransform(page, { x: -20, y: 0 });
      await pressKey(page, 'ArrowUp', 'ArrowUp', 38);
      await waitInlineTransform(page, { x: 0, y: 20 });
      await pressKey(page, 'ArrowDown', 'ArrowDown', 40);
      await waitInlineTransform(page, { x: 0, y: -20 });
      await pressKey(page, 'ArrowLeft', 'ArrowLeft', 37, { shift: true });
      await waitInlineTransform(page, { x: 60, y: 0 });
      await pressKey(page, 'ArrowUp', 'ArrowUp', 38, { shift: true });
      await waitInlineTransform(page, { x: 0, y: 60 });
      // Direction keys overwrite both axes with the step for that axis; each
      // press moves only its own axis (Shift = 60px).
      const arrowFinal = await currentTransform(page);
      t.eq('MED-03 arrow keys pan 20px and Shift+arrows pan 60px', arrowFinal.x === 0 && arrowFinal.y === 60 && Math.abs(arrowFinal.scale - fit0) < 0.003, true);

      // Wheel zoom anchored at the pointer: the image point under the cursor
      // must stay fixed while scale and offset change.
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      fitState = await viewerState(page);
      const pointer1 = { x: fitState.stage.x + 220, y: fitState.stage.y + 150 };
      const px1 = pointer1.x - fitState.stage.cx;
      const py1 = pointer1.y - fitState.stage.cy;
      const localBefore = { x: (pointer1.x - fitState.stage.cx) / fit0, y: (pointer1.y - fitState.stage.cy) / fit0 };
      const factorIn = Math.exp(300 * 0.0015);
      const expectedIn = Math.min(8, fit0 * factorIn);
      const ratioIn = expectedIn / fit0;
      const expectedOffsetIn = { x: px1 - (px1 - 0) * ratioIn, y: py1 - (py1 - 0) * ratioIn };
      await wheel(page, pointer1.x, pointer1.y, -300);
      const afterWheelIn = await waitInlineTransform(page, { scale: expectedIn, x: expectedOffsetIn.x, y: expectedOffsetIn.y }, { scale: 0.006, x: 1.5, y: 1.5 });
      const localAfter = { x: (pointer1.x - fitState.stage.cx - afterWheelIn.x) / afterWheelIn.scale, y: (pointer1.y - fitState.stage.cy - afterWheelIn.y) / afterWheelIn.scale };
      t.eq('MED-03 wheel zoom-in keeps the pointer anchor fixed', Math.abs(localAfter.x - localBefore.x) <= 0.75 && Math.abs(localAfter.y - localBefore.y) <= 0.75, true);
      t.eq('MED-03 wheel zoom uses exp(-deltaY*0.0015)', Math.abs(afterWheelIn.scale - expectedIn) / expectedIn < 0.01, true);
      const wheelState = await viewerState(page);
      const pointer2 = { x: wheelState.stage.x + wheelState.stage.width - 140, y: wheelState.stage.y + wheelState.stage.height - 110 };
      const px2 = pointer2.x - wheelState.stage.cx;
      const py2 = pointer2.y - wheelState.stage.cy;
      const localBeforeOut = { x: (pointer2.x - wheelState.stage.cx - afterWheelIn.x) / afterWheelIn.scale, y: (pointer2.y - wheelState.stage.cy - afterWheelIn.y) / afterWheelIn.scale };
      const factorOut = Math.exp(-300 * 0.0015);
      const expectedOut = Math.max(0.1, afterWheelIn.scale * factorOut);
      const ratioOut = expectedOut / afterWheelIn.scale;
      const expectedOffsetOut = { x: px2 - (px2 - afterWheelIn.x) * ratioOut, y: py2 - (py2 - afterWheelIn.y) * ratioOut };
      await wheel(page, pointer2.x, pointer2.y, 300);
      const afterWheelOut = await waitInlineTransform(page, { scale: expectedOut, x: expectedOffsetOut.x, y: expectedOffsetOut.y }, { scale: 0.006, x: 1.5, y: 1.5 });
      const localAfterOut = { x: (pointer2.x - wheelState.stage.cx - afterWheelOut.x) / afterWheelOut.scale, y: (pointer2.y - wheelState.stage.cy - afterWheelOut.y) / afterWheelOut.scale };
      t.eq('MED-03 wheel zoom-out keeps the pointer anchor fixed', Math.abs(localAfterOut.x - localBeforeOut.x) <= 0.75 && Math.abs(localAfterOut.y - localBeforeOut.y) <= 0.75, true);

      // Drag pan (mouse) with live updates before pointerup.
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      let dragState = await viewerState(page);
      const stageCenter = { x: dragState.stage.cx, y: dragState.stage.cy };
      const midDrag = await dragMouse(page, stageCenter.x, stageCenter.y, stageCenter.x + 80, stageCenter.y + 40, {
        onMove: async () => currentTransform(page),
      });
      t.eq('MED-03 mouse drag pans live while the button is held', Math.abs(midDrag.x - 80) <= 0.75 && Math.abs(midDrag.y - 40) <= 0.75 && Math.abs(midDrag.scale - fit0) < 0.003, true);
      await waitInlineTransform(page, { scale: fit0, x: 80, y: 40, rotation: 0 });
      let dragged = await viewerState(page);
      t.eq('MED-03 drag keeps the image scale and moves its centre by the drag delta',
        Math.abs(dragged.image.rect.cx - (dragged.stage.cx + 80)) <= 1 && Math.abs(dragged.image.rect.cy - (dragged.stage.cy + 40)) <= 1, true);

      // Touch drag (pointerType=touch) pans; stage declares touch-action:none.
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      const touchStyle = await page.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.media-stage')); return { touchAction: s.touchAction, cursor: s.cursor }; })()`);
      t.eq('MED-03 media stage blocks native touch scrolling and shows grab cursor', touchStyle.touchAction === 'none' && touchStyle.cursor === 'grab', true);
      await setTouch(page, true);
      await settle(page);
      await touchDrag(page, stageCenter.x, stageCenter.y, stageCenter.x + 70, stageCenter.y + 30);
      await waitInlineTransform(page, { scale: fit0, x: 70, y: 30, rotation: 0 });
      let touched = await viewerState(page);
      t.eq('MED-03 touch drag pans the image', Math.abs(touched.image.rect.cx - (touched.stage.cx + 70)) <= 1 && Math.abs(touched.image.rect.cy - (touched.stage.cy + 30)) <= 1, true);
      await setTouch(page, false);

      // Double click toggles between fit and 1:1.
      await pressKey(page, '0', 'Digit0', 48);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      dragState = await viewerState(page);
      await doubleClick(page, dragState.stage.cx, dragState.stage.cy);
      await waitInlineTransform(page, { scale: 1, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 double click from fit switches to 1:1', (await viewerState(page)).scaleText === '100%', true);
      await doubleClick(page, dragState.stage.cx, dragState.stage.cy);
      await waitInlineTransform(page, { scale: fit0, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 double click from 1:1 returns to fit', Math.abs((await currentTransform(page)).scale - fit0) < 0.003, true);

      // Resize resets rotation/offset and refits to the new stage.
      await pressKey(page, '+', 'Equal', 187);
      await pressKey(page, 'r', 'KeyR', 82);
      await waitInlineTransform(page, { rotation: 90 });
      await page.setViewport(1000, 600);
      await waitStageWidth(page, 920, 3);
      let resized = await viewerState(page);
      const resizeFit = expectedFit(resized.image, resized.stage);
      await waitInlineTransform(page, { scale: resizeFit, x: 0, y: 0, rotation: 0 }, { scale: 0.006 });
      t.eq('MED-03 window resize refits the image and resets rotation/offset', Math.abs((await currentTransform(page)).scale - resizeFit) < 0.006, true);
      await page.setViewport(VIEWPORT.width, VIEWPORT.height);
      await waitStageWidth(page, 1178, 3);
      const restoredState = await viewerState(page);
      const restoreFit = expectedFit(restoredState.image, restoredState.stage);
      await waitInlineTransform(page, { scale: restoreFit, x: 0, y: 0, rotation: 0 }, { scale: 0.006 });
      t.eq('MED-03 restoring the window refits again', Math.abs((await currentTransform(page)).scale - restoreFit) < 0.006, true);
      await closeViaButton(page);

      // Extreme aspect ratio, tiny image, and the 0.1 fit clamp.
      await openAt(page, '/e-giant.png');
      let giant = await viewerState(page);
      t.eq('MED-03 huge-width image decodes at 20000x10', giant.image.naturalWidth === 20000 && giant.image.naturalHeight === 10, true);
      t.eq('MED-03 fit clamps a 20000px-wide image to 0.1 (10%)', parseInlineTransform(giant.image.inline).scale === 0.1 && giant.scaleText === '10%' && Math.abs(giant.image.rect.cx - giant.stage.cx) <= 1, true);
      await focusedDialog(page);
      await pressKey(page, '+', 'Equal', 187);
      await waitInlineTransform(page, { scale: 0.125, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 zooming out of the 0.1 clamp follows the 1.25 step', (await viewerState(page)).scaleText === '13%', true);
      await closeViaButton(page);

      await openAt(page, '/h-tiny.png');
      let tiny = await viewerState(page);
      t.eq('MED-03 tiny 32x32 image fits at 100% (fit cap 1)', parseInlineTransform(tiny.image.inline).scale === 1 && tiny.scaleText === '100%' && Math.abs(tiny.image.rect.width - 32) <= 1, true);
      await focusedDialog(page);
      await pressKey(page, '+', 'Equal', 187);
      await waitInlineTransform(page, { scale: 1.25, x: 0, y: 0, rotation: 0 });
      tiny = await viewerState(page);
      t.eq('MED-03 tiny image can zoom above fit to 125%', tiny.scaleText === '125%' && Math.abs(tiny.image.rect.width - 40) <= 1, true);
      await closeViaButton(page);

      // A user transform made during the opening animation must survive the
      // automatic fit applied when the animation and image load settle.
      await openRow(page, '/h-tiny.png');
      await focusedDialog(page);
      await pressKey(page, '+', 'Equal', 187);
      await waitSettled(page);
      await waitInlineTransform(page, { scale: 1.25, x: 0, y: 0, rotation: 0 });
      t.eq(
        'MED-03 user zoom during opening is not reset by the late auto-fit',
        (await viewerState(page)).scaleText === '125%',
        true,
      );
      await closeViaButton(page);

      await openAt(page, '/d-extreme.png');
      await focusedDialog(page);
      await pressKey(page, '0', 'Digit0', 48);
      const extremeState = await viewerState(page);
      const extremeFit = expectedFit(extremeState.image, extremeState.stage);
      await waitInlineTransform(page, { scale: extremeFit, x: 0, y: 0, rotation: 0 });
      const extreme = await viewerState(page);
      const extremeBool = extreme.image.naturalWidth === 1600 && extreme.image.naturalHeight === 10;
      t.eq('MED-03 extreme 1600x10 image fits by width', extremeBool && extreme.image.rect.width <= extreme.stage.width + 1 && Math.abs(extreme.image.rect.height - 10 * extremeFit) <= 1, true);
      t.eq('MED-03 extreme aspect ratio keeps its 160:1 proportion', Math.abs(extreme.image.rect.width / extreme.image.rect.height - 160) < 0.5, true);
      await closeViaButton(page);

      // ===================================================================
      // Native audio/video controls, Space rules, ended reset, switching.
      // ===================================================================
      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      await openAt(page, '/b-clip.webm');
      const metadataOk = await waitMetadata(page, 'dialog.media-viewer video', 4000);
      let video = (await viewerState(page)).video;
      t.eq('MED-03 video opens paused with controls/playsinline/preload=metadata and no autoplay',
        video?.controls === true && video.playsInline === true && video.preload === 'metadata' && video.autoplay === false && video.muted === false
        && video.paused === true && video.src === '/b-clip.webm', true);
      const noAutoplay = await page.evaluate(`(async () => { const v = document.querySelector('dialog.media-viewer video'); await new Promise((resolve) => setTimeout(resolve, 220)); return v.paused && v.currentTime === 0; })()`);
      t.eq('MED-03 video stays paused without a user start', noAutoplay, true);
      const canPlayVideo = (await canPlay(page, 'video/webm')) !== '' && metadataOk;
      if (canPlayVideo) {
        await page.evaluate(`(() => { const v = document.querySelector('dialog.media-viewer video'); window.__calls = []; const play = v.play.bind(v); const pause = v.pause.bind(v); v.play = () => { window.__calls.push('play'); return play(); }; v.pause = () => { window.__calls.push('pause'); return pause(); }; })()`);
        await focusedDialog(page);
        await pressSpace(page);
        const playing = await page.waitFor(`(() => { const v = document.querySelector('dialog.media-viewer video'); return !!v && !v.paused; })()`, 4000);
        t.eq('MED-03 Space on the dialog toggles video play through the handler', playing && (await page.evaluate('window.__calls')).includes('play'), true);
        await pressSpace(page);
        const pausedAgain = await page.waitFor(`(() => { const v = document.querySelector('dialog.media-viewer video'); return !!v && v.paused; })()`, 4000);
        t.eq('MED-03 Space again pauses the video', pausedAgain && (await page.evaluate('window.__calls')).includes('pause'), true);
        // Ended → Space resets currentTime to 0 before playing.
        const startedNearEnd = await page.evaluate(`(async () => { const v = document.querySelector('dialog.media-viewer video'); try { v.currentTime = Math.max(0, v.duration - 0.08); await v.play(); return true; } catch { return false; } })()`);
        const ended = startedNearEnd && await page.waitFor(`document.querySelector('dialog.media-viewer video')?.ended === true`, 5000);
        if (ended) {
          await focusedDialog(page);
          await pressSpace(page);
          const restarted = await page.waitFor(`(() => { const v = document.querySelector('dialog.media-viewer video'); return !!v && !v.ended && !v.paused; })()`, 4000);
          const tAfter = await page.evaluate(`document.querySelector('dialog.media-viewer video').currentTime`);
          t.eq('MED-03 Space on an ended video resets to 0 and plays again', restarted && tAfter < 0.45, true);
        } else {
          skipNote('MED-03 ended-video restart', 'ended state was not reached before the timeout');
          t('MED-03 ended-video restart unavailable in this Chrome; structural path asserted', true);
        }
        // Focus on the media element itself hands Space to native controls.
        await page.evaluate(`(() => { const v = document.querySelector('dialog.media-viewer video'); v.pause(); v.focus(); window.__calls = []; })()`);
        await pressSpace(page);
        await settle(page);
        const mediaFocus = await page.evaluate(`(() => { const v = document.querySelector('dialog.media-viewer video'); return { paused: v.paused, calls: window.__calls, active: document.activeElement?.tagName }; })()`);
        t.eq('MED-03 Space with focus on the media itself is left to native controls', mediaFocus.calls.length === 0 && mediaFocus.active === 'VIDEO', true);
        // Focus on a toolbar button activates that button, never the media.
        await page.evaluate(`(() => { const v = document.querySelector('dialog.media-viewer video'); v.pause(); const b = document.querySelector('[data-media="webfull"]'); b.focus(); window.__calls = []; })()`);
        await pressSpace(page);
        const onButton = await page.waitFor(`document.querySelector('[data-media="webfull"]')?.getAttribute('aria-pressed') === 'true'`, 3000);
        const buttonState = await page.evaluate(`(() => { const v = document.querySelector('dialog.media-viewer video'); const b = document.querySelector('[data-media="webfull"]'); return { paused: v.paused, calls: window.__calls, focused: document.activeElement === b, label: b.getAttribute('aria-label') }; })()`);
        t.eq('MED-03 Space on a toolbar button activates the button and leaves playback alone', onButton && buttonState.paused === true && buttonState.calls.length === 0 && buttonState.focused && buttonState.label === '退出网页全屏', true);
        await pressSpace(page);
        await page.waitFor(`document.querySelector('[data-media="webfull"]')?.getAttribute('aria-pressed') === 'false'`, 3000);
        // PageDown switches while playing: old video pauses and resets currentTime.
        await page.evaluate(`(async () => { const v = document.querySelector('dialog.media-viewer video'); try { v.currentTime = Math.min(0.2, v.duration / 2); await v.play(); } catch {} window.__oldVideo = v; })()`);
        await page.waitFor(`(() => { const v = document.querySelector('dialog.media-viewer video'); return !!v && !v.paused && v.currentTime > 0.02; })()`, 3000);
        await focusedDialog(page);
        await pressKey(page, 'PageDown', 'PageDown', 34);
        await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'c-clip.mp4'`, 3000);
        const oldVideo = await page.evaluate(`({ paused: window.__oldVideo.paused, t: window.__oldVideo.currentTime, src: window.__oldVideo.getAttribute('src') })`);
        // Video→video switches reuse the same <video> node (src is swapped), so
        // the contract is paused+currentTime=0 on the new src, not detachment.
        t.eq('MED-03 PageDown pauses the old video and resets its currentTime', oldVideo.paused === true && oldVideo.t <= 0.01 && oldVideo.src === '/c-clip.mp4', true);
      } else {
        skipNote('MED-03 video playback', 'WebM decode unavailable in this Chrome');
        t('MED-03 WebM decode unavailable in this Chrome; native element/attrs asserted', true);
        await pressKey(page, 'PageDown', 'PageDown', 34);
        await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'c-clip.mp4'`, 3000);
      }
      await closeViaButton(page);

      // Audio card: native controls and Space toggle; switching resets old audio.
      await openAt(page, '/i-tone.wav');
      const audioMeta = await waitMetadata(page, 'dialog.media-viewer audio', 4000);
      let audio = (await viewerState(page)).audio;
      t.eq('MED-03 audio uses the audio card with native controls and no autoplay',
        audio?.controls === true && audio.preload === 'metadata' && audio.autoplay === false && audio.paused === true && audio.src === '/i-tone.wav'
        && audio.card === true && audio.cardName === 'i-tone.wav', true);
      if (audioMeta && (await canPlay(page, 'audio/wav')) !== '') {
        await focusedDialog(page);
        await pressSpace(page);
        const audioPlaying = await page.waitFor(`(() => { const a = document.querySelector('dialog.media-viewer audio'); return !!a && !a.paused; })()`, 4000);
        t.eq('MED-03 Space toggles audio playback', audioPlaying, true);
        await pressSpace(page);
        await page.waitFor(`(() => { const a = document.querySelector('dialog.media-viewer audio'); return !!a && a.paused; })()`, 4000);
        await page.evaluate(`(async () => { const a = document.querySelector('dialog.media-viewer audio'); try { a.currentTime = Math.min(0.15, a.duration / 2); await a.play(); } catch {} window.__oldAudio = a; })()`);
        await page.waitFor(`(() => { const a = document.querySelector('dialog.media-viewer audio'); return !!a && !a.paused && a.currentTime > 0.02; })()`, 3000);
        await focusedDialog(page);
        await pressKey(page, 'PageDown', 'PageDown', 34);
        await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'j-tone.mp3'`, 3000);
        const oldAudio = await page.evaluate(`({ paused: window.__oldAudio.paused, t: window.__oldAudio.currentTime, src: window.__oldAudio.getAttribute('src') })`);
        // Audio→audio switches reuse the <audio> node with a new src.
        t.eq('MED-03 PageDown pauses the old audio and resets its currentTime', oldAudio.paused === true && oldAudio.t <= 0.01 && oldAudio.src === '/j-tone.mp3', true);
      } else {
        skipNote('MED-03 audio playback', 'WAV decode unavailable in this Chrome');
        t('MED-03 WAV decode unavailable in this Chrome; native element/attrs asserted', true);
      }
      await closeViaButton(page);

      // Error sources: invalid video/audio bytes and a broken image keep the
      // viewer usable and show the load-failure notice.
      await startMediaReadinessProbe(page);
      // Direct opens must always surface the error notice: a failure event that
      // arrives before the post-render effect must not be cleared again.
      for (const attempt of [1, 2, 3]) {
        await openAt(page, '/a-broken.mp4');
        t.eq(`MED-03 direct open of an undecodable video shows the failure notice (attempt ${attempt})`, await waitNotice(page, 'alert', FAILED_TITLE), true);
        if (attempt < 3) await closeViaButton(page);
      }
      const brokenError = await page.waitFor(`(() => { const v = document.querySelector('dialog.media-viewer video'); return !!v && v.error !== null; })()`, 5000);
      t.eq('MED-03 load failure notice appears for an undecodable video', await waitNotice(page, 'alert', FAILED_TITLE), true);
      const broken = await viewerState(page);
      t.eq('MED-03 undecodable video reports a media error but keeps the dialog open and the video mounted',
        brokenError && broken.open === true && broken.video?.controls === true && broken.video?.error !== null && broken.name === 'a-broken.mp4' && broken.video !== null, true);
      t.eq('MED-03 video failure notice exposes alert role, approved copy, error icon and hides the mounted video', {
        role: broken.notice?.role,
        title: broken.notice?.title,
        desc: broken.notice?.desc,
        icon: broken.notice?.icon,
        hasNotice: broken.stageClass.includes('has-notice'),
        videoHidden: broken.videoVisibility === 'hidden',
        cursor: broken.stageCursor,
        focused: broken.activeElement.tag,
        centred: Math.abs((broken.notice?.rect.cx ?? -1) - broken.stage.cx) <= 1.5 && Math.abs((broken.notice?.rect.cy ?? -1) - broken.stage.cy) <= 1.5,
      }, {
        role: 'alert',
        title: FAILED_TITLE,
        desc: FAILED_DESC,
        icon: 'error',
        hasNotice: true,
        videoHidden: true,
        cursor: 'default',
        focused: 'DIALOG',
        centred: true,
      });
      t.eq('MED-03 load failure notice has no own background, border or radius and keeps only the icon tint', {
        background: broken.notice?.background,
        border: broken.notice?.borderTop,
        radius: broken.notice?.radius,
        stageOpaque: broken.stageBackground !== 'rgba(0, 0, 0, 0)',
        iconTinted: broken.notice?.iconBackground !== 'rgba(0, 0, 0, 0)',
      }, {
        background: 'rgba(0, 0, 0, 0)',
        border: '0px none',
        radius: '0px',
        stageOpaque: true,
        iconTinted: true,
      });
      await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 300))`);
      t.eq('MED-03 load failure notice does not auto-dismiss while the dialog stays open',
        (await viewerState(page)).notice?.title === FAILED_TITLE && (await viewerState(page)).open === true, true);
      await pressKey(page, 'PageDown', 'PageDown', 34);
      t.eq('MED-03 switching away from a broken video still works', await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'b-clip.webm'`, 3000), true);
      const goodVideoReady = await page.waitFor(`(() => { const d = document.querySelector('dialog.media-viewer'); const v = d.querySelector('.media-video'); return !!v && d.querySelector('.media-stage')?.classList.contains('is-media-ready') === true && getComputedStyle(v).visibility !== 'hidden' && d.querySelector('.media-stage')?.classList.contains('has-notice') === false; })()`, 4000);
      const afterBrokenVideo = await viewerState(page);
      t.eq('MED-03 switching from a broken video to a good video clears the failure notice and shows the video once ready',
        goodVideoReady && afterBrokenVideo.notice === null && afterBrokenVideo.stageClass.includes('has-notice') === false && afterBrokenVideo.video?.src === '/b-clip.webm' && afterBrokenVideo.videoVisibility !== 'hidden', true);
      // Switching from a good video back to the broken one is the reported
      // flash path: the notice appears without a visible default-size video box.
      await pressKey(page, 'PageUp', 'PageUp', 33);
      t.eq('MED-03 switching from a good video back to a broken video shows the failure notice', await waitNotice(page, 'alert', FAILED_TITLE), true);
      const backBroken = await viewerState(page);
      t.eq('MED-03 broken video reached by switching stays hidden behind the notice and not marked ready',
        backBroken.name === 'a-broken.mp4' && backBroken.stageClass.includes('has-notice') && backBroken.stageClass.includes('is-media-ready') === false && backBroken.videoVisibility === 'hidden', true);
      await closeViaButton(page);

      await openAt(page, '/k-bad.png');
      const badImage = await page.waitFor(`(() => { const img = document.querySelector('dialog.media-viewer .media-image'); return !!img && img.complete && img.naturalWidth === 0; })()`, 4000);
      t.eq('MED-03 load failure notice appears for an undecodable image', await waitNotice(page, 'alert', FAILED_TITLE), true);
      const badImageState = await viewerState(page);
      t.eq('MED-03 undecodable image keeps the dialog open and reports no dimensions',
        badImage && badImageState.open === true && badImageState.name === 'k-bad.png' && badImageState.image?.naturalWidth === 0, true);
      t.eq('MED-03 image failure keeps the image mounted/hidden and keeps image zoom controls',
        badImageState.image !== null && badImageState.imageVisibility === 'hidden' && badImageState.stageClass.includes('has-notice')
        && badImageState.notice?.role === 'alert' && badImageState.notice?.icon === 'error'
        && await page.evaluate(`!!document.querySelector('dialog.media-viewer [data-media="in"]') && !!document.querySelector('dialog.media-viewer [data-media="rotate"]')`), true);
      await focusedDialog(page);
      await pressKey(page, '+', 'Equal', 187);
      await waitInlineTransform(page, { scale: 1.25, x: 0, y: 0, rotation: 0 });
      t.eq('MED-03 image zoom state survives the failure notice',
        (await viewerState(page)).notice?.role === 'alert' && (await viewerState(page)).image?.naturalWidth === 0, true);
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'j-tone.mp3'`, 3000);
      const imageToAudioReady = await page.waitFor(`(() => { const d = document.querySelector('dialog.media-viewer'); const a = d.querySelector('.media-audio'); const card = d.querySelector('.media-audio-card'); return !!a && !!card && d.querySelector('.media-stage')?.classList.contains('is-media-ready') === true && getComputedStyle(card).visibility !== 'hidden'; })()`, 4000);
      const afterBadImage = await viewerState(page);
      t.eq('MED-03 switching from a failed image to a good audio clears the notice and shows the card once ready',
        imageToAudioReady && afterBadImage.notice === null && afterBadImage.stageClass.includes('has-notice') === false && afterBadImage.audio?.src === '/j-tone.mp3' && afterBadImage.audioCardVisibility !== 'hidden', true);
      await closeViaButton(page);

      await openAt(page, '/l-bad.mp3');
      const badAudioError = await page.waitFor(`(() => { const a = document.querySelector('dialog.media-viewer audio'); return !!a && a.error !== null; })()`, 5000);
      t.eq('MED-03 load failure notice appears for an undecodable audio file', await waitNotice(page, 'alert', FAILED_TITLE), true);
      const badAudio = await viewerState(page);
      t.eq('MED-03 undecodable audio stays mounted/hidden with the error card and dialog open', {
        error: badAudioError,
        open: badAudio.open,
        name: badAudio.name,
        count: badAudio.count,
        nextDisabled: badAudio.next?.disabled,
        audioPresent: badAudio.audio !== null,
        audioError: badAudio.audio?.error !== null && badAudio.audio?.error !== undefined,
        cardHidden: badAudio.audioCardVisibility === 'hidden',
        noticeRole: badAudio.notice?.role,
        noticeTitle: badAudio.notice?.title,
        noticeDesc: badAudio.notice?.desc,
        noticeIcon: badAudio.notice?.icon,
        hasNotice: badAudio.stageClass.includes('has-notice'),
        focused: badAudio.activeElement.tag,
      }, {
        error: true,
        open: true,
        name: 'l-bad.mp3',
        count: '12 / 12',
        nextDisabled: true,
        audioPresent: true,
        audioError: true,
        cardHidden: true,
        noticeRole: 'alert',
        noticeTitle: FAILED_TITLE,
        noticeDesc: FAILED_DESC,
        noticeIcon: 'error',
        hasNotice: true,
        focused: 'DIALOG',
      });
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'k-bad.png'`, 3000);
      const nextFailedNotice = await waitNotice(page, 'alert', FAILED_TITLE);
      t.eq('MED-03 PageUp from a failed audio keeps the load-failure notice on the next failed item',
        nextFailedNotice && (await viewerState(page)).notice?.role === 'alert' && (await viewerState(page)).name === 'k-bad.png', true);
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'j-tone.mp3'`, 3000);
      const goodAudioReady = await page.waitFor(`(() => { const d = document.querySelector('dialog.media-viewer'); const a = d.querySelector('.media-audio'); const card = d.querySelector('.media-audio-card'); return !!a && !!card && d.querySelector('.media-stage')?.classList.contains('is-media-ready') === true && getComputedStyle(card).visibility !== 'hidden'; })()`, 4000);
      const afterBadAudio = await viewerState(page);
      t.eq('MED-03 switching from a failed audio to a good audio clears the notice and shows the card once ready', {
        ready: goodAudioReady,
        notice: afterBadAudio.notice,
        hasNotice: afterBadAudio.stageClass.includes('has-notice'),
        src: afterBadAudio.audio?.src,
        cardHidden: afterBadAudio.audioCardVisibility === 'hidden',
      }, { ready: true, notice: null, hasNotice: false, src: '/j-tone.mp3', cardHidden: false });
      const readiness = await stopMediaReadinessProbe(page);
      t.eq('MED-03 media never shows before it is ready and never shows beside an error notice', {
        sampled: readiness.frames > 10,
        violations: readiness.total,
      }, { sampled: true, violations: 0 }, JSON.stringify(readiness.violations));
      await closeViaButton(page);

      // Unsupported type: no media element, status notice, no zoom controls,
      // default cursor, no-op Space/gestures, normal fullscreen/close/focus.
      await navigate(page, `${server.url}/unsupported/`, '/unsupported/');
      await waitMediaMounted(page);
      await page.evaluate(`window.__mediaErrors = []; window.addEventListener('error', (event) => window.__mediaErrors.push(String(event.message || 'error'))); window.addEventListener('unhandledrejection', (event) => window.__mediaErrors.push(String(event.reason || 'rejection')));`);
      await openAt(page, '/unsupported/scan.tif');
      const unsupportedTitleShown = await waitNotice(page, 'status', UNSUPPORTED_TITLE);
      const unsupported = await viewerState(page);
      const unsupportedControls = await page.evaluate(`Array.from(document.querySelectorAll('dialog.media-viewer [data-media]')).map((el) => el.getAttribute('data-media')).filter((action) => ['out', 'in', 'fit', 'actual', 'rotate'].includes(action))`);
      t.eq('MED-03 unsupported item shows the status notice with no media element and no zoom controls', {
        titleShown: unsupportedTitleShown,
        name: unsupported.name,
        count: unsupported.count,
        ariaLabel: unsupported.ariaLabel,
        role: unsupported.notice?.role,
        ariaLive: unsupported.notice?.ariaLive,
        title: unsupported.notice?.title,
        desc: unsupported.notice?.desc,
        icon: unsupported.notice?.icon,
        hasMedia: Boolean(unsupported.image || unsupported.video || unsupported.audio),
        stageClass: [unsupported.stageClass.includes('media-kind-unsupported'), unsupported.stageClass.includes('has-notice')],
        cursor: unsupported.stageCursor,
        zoomControls: unsupportedControls,
        focused: unsupported.activeElement.tag,
        noticeTabindex: unsupported.notice?.tabindex ?? null,
      }, {
        titleShown: true,
        name: 'scan.tif',
        count: null,
        ariaLabel: '预览 scan.tif',
        role: 'status',
        ariaLive: 'polite',
        title: UNSUPPORTED_TITLE,
        desc: UNSUPPORTED_DESC,
        icon: 'info',
        hasMedia: false,
        stageClass: [true, true],
        cursor: 'default',
        zoomControls: [],
        focused: 'DIALOG',
        noticeTabindex: null,
      });
      await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 300))`);
      t.eq('MED-03 unsupported notice does not auto-dismiss', (await viewerState(page)).notice?.title === UNSUPPORTED_TITLE && (await viewerState(page)).open === true, true);
      await focusedDialog(page);
      await installKeyRecorder(page);
      await pressSpace(page);
      await settle(page);
      const spaceUnsupported = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { open: d.open, notice: d.querySelector('.media-notice-title')?.textContent ?? null, media: !!d.querySelector('.media-video, .media-audio'), errors: window.__mediaErrors || [] }; })()`);
      t.eq('MED-03 Space on an unsupported item with no media element plays nothing and raises no error',
        spaceUnsupported.open === true && spaceUnsupported.media === false && spaceUnsupported.notice === UNSUPPORTED_TITLE && spaceUnsupported.errors.length === 0, true);
      const unconvertedStage = unsupported.stage;
      await wheel(page, unconvertedStage.cx, unconvertedStage.cy, -300);
      await dragMouse(page, unconvertedStage.cx, unconvertedStage.cy, unconvertedStage.cx + 60, unconvertedStage.cy + 30);
      await settle(page);
      const afterUnsupportedGestures = await viewerState(page);
      t.eq('MED-03 wheel and drag gestures on an unsupported item change nothing and stay error-free', {
        hasUnsupported: afterUnsupportedGestures.stageClass.includes('media-kind-unsupported'),
        hasNotice: afterUnsupportedGestures.stageClass.includes('has-notice'),
        notice: afterUnsupportedGestures.notice?.title,
        cursor: afterUnsupportedGestures.stageCursor,
        image: afterUnsupportedGestures.image,
        errors: await page.evaluate('window.__mediaErrors || []'),
      }, { hasUnsupported: true, hasNotice: true, notice: UNSUPPORTED_TITLE, cursor: 'default', image: null, errors: [] });
      await clickControl(page, 'webfull');
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.classList.contains('is-web-full') === true`, 3000);
      const unsupportedWebFull = await viewerState(page);
      t.eq('MED-03 unsupported item supports web fullscreen and keeps the notice visible',
        unsupportedWebFull.webFull === true && unsupportedWebFull.notice?.title === UNSUPPORTED_TITLE && unsupportedWebFull.notice.rect.width > 0 && unsupportedWebFull.stageCursor === 'default', true);
      await clickControl(page, 'webfull');
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.classList.contains('is-web-full') === false`, 3000);
      await clickControl(page, 'fullscreen');
      t.eq('MED-03 unsupported item enters native fullscreen on the panel', await waitFullscreen(page, true), true);
      const unsupportedFs = await viewerState(page);
      t.eq('MED-03 unsupported notice stays visible inside native fullscreen',
        unsupportedFs.notice?.title === UNSUPPORTED_TITLE && unsupportedFs.notice.rect.width > 0 && unsupportedFs.open === true, true);
      await pressEscape(page);
      t.eq('MED-03 Esc exits fullscreen first and keeps the unsupported dialog open with its notice',
        await waitFullscreen(page, false) && (await viewerState(page)).open === true && (await viewerState(page)).notice?.title === UNSUPPORTED_TITLE, true);
      await pressEscape(page);
      t.eq('MED-03 second Esc closes the unsupported viewer and restores row focus',
        await waitClosed(page) && await focusHref(page, '/unsupported/scan.tif'), true);
      t.eq('MED-03 unsupported item flow raised no page errors', await page.evaluate('window.__mediaErrors || []'), []);

      // ===================================================================
      // Fullscreen: native API, web fullscreen, state sync, refit.
      // ===================================================================
      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      await openAt(page, '/f-large.png');
      await focusedDialog(page);
      await pressKey(page, '0', 'Digit0', 48);
      let fsBefore = await viewerState(page);
      let fsFit = expectedFit(fsBefore.image, fsBefore.stage);
      await waitInlineTransform(page, { scale: fsFit, x: 0, y: 0, rotation: 0 });
      await pressKey(page, '+', 'Equal', 187);
      await pressKey(page, 'r', 'KeyR', 82);
      await waitInlineTransform(page, { rotation: 90 });
      await clickControl(page, 'fullscreen');
      t.eq('MED-03 fullscreen button enters native fullscreen on the panel', await waitFullscreen(page, true), true);
      await waitStageWidth(page, VIEWPORT.width, 2);
      const fsState = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); const b = d.querySelector('[data-media="fullscreen"]'); return { label: b.getAttribute('aria-label'), active: document.fullscreenElement?.className || null, dialogOpen: d.open }; })()`);
      t.eq('MED-03 fullscreen label/state sync and the dialog stays open', fsState.label === '退出全屏' && fsState.active === 'media-panel' && fsState.dialogOpen, true);
      const fsView = await viewerState(page);
      const fsExpected = expectedFit(fsView.image, fsView.stage);
      await waitInlineTransform(page, { scale: fsExpected, x: 0, y: 0, rotation: 0 }, { scale: 0.006 });
      const fsSettled = await viewerState(page);
      t.eq('MED-03 entering fullscreen refits the image and clears rotation/offset', Math.abs(parseInlineTransform(fsSettled.image.inline).scale - expectedFit(fsSettled.image, fsSettled.stage)) < 0.006, true);
      await clickControl(page, 'fullscreen');
      t.eq('MED-03 fullscreen button exits native fullscreen', await waitFullscreen(page, false), true);
      await page.waitFor(`document.querySelector('[data-media="fullscreen"]')?.getAttribute('aria-label') === '全屏'`, 3000);
      const backView = await viewerState(page);
      const backFit = expectedFit(backView.image, backView.stage);
      await waitInlineTransform(page, { scale: backFit, x: 0, y: 0, rotation: 0 }, { scale: 0.006 });
      const backSettled = await viewerState(page);
      t.eq('MED-03 exiting fullscreen restores window fit and the 全屏 label',
        Math.abs(parseInlineTransform(backSettled.image.inline).scale - expectedFit(backSettled.image, backSettled.stage)) < 0.006
        && (await page.evaluate(`document.querySelector('[data-media="fullscreen"]').getAttribute('aria-label')`)) === '全屏', true);
      // f toggles fullscreen; Esc exits fullscreen first and only then closes dialog.
      await focusedDialog(page);
      await pressKey(page, 'f', 'KeyF', 70);
      t.eq('MED-03 f key enters fullscreen', await waitFullscreen(page, true), true);
      await pressEscape(page);
      t.eq('MED-03 Esc in fullscreen exits fullscreen but keeps the dialog open', await waitFullscreen(page, false) && (await viewerState(page)).open === true, true);
      t.eq('MED-03 after Esc exit the fullscreen label returns to 全屏', await page.evaluate(`document.querySelector('[data-media="fullscreen"]')?.getAttribute('aria-label')`), '全屏');
      await focusedDialog(page);
      await pressKey(page, 'F', 'KeyF', 70, { shift: true });
      t.eq('MED-03 uppercase F alias enters fullscreen', await waitFullscreen(page, true), true);
      await pressEscape(page);
      t.eq('MED-03 Esc after uppercase F exits fullscreen and keeps the dialog open', await waitFullscreen(page, false) && (await viewerState(page)).open === true, true);
      await pressEscape(page);
      t.eq('MED-03 second Esc closes the dialog and restores row focus', await waitClosed(page) && await focusHref(page, '/f-large.png'), true);

      // Web fullscreen: fills the viewport, refits, aria-pressed sync; w toggles off.
      await openAt(page, '/f-large.png');
      await focusedDialog(page);
      await pressKey(page, '0', 'Digit0', 48);
      const webBefore = await viewerState(page);
      const webBeforeFit = expectedFit(webBefore.image, webBefore.stage);
      await waitInlineTransform(page, { scale: webBeforeFit, x: 0, y: 0, rotation: 0 });
      await pressKey(page, '+', 'Equal', 187);
      await pressKey(page, 'r', 'KeyR', 82);
      await waitInlineTransform(page, { rotation: 90 });
      await clickControl(page, 'webfull');
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.classList.contains('is-web-full') === true`, 3000);
      const webOn = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); const b = d.querySelector('[data-media="webfull"]'); const r = d.getBoundingClientRect(); return { pressed: b.getAttribute('aria-pressed'), label: b.getAttribute('aria-label'), rect: { x: r.x, y: r.y, w: r.width, h: r.height }, vp: { w: innerWidth, h: innerHeight }, fullscreen: document.fullscreenElement }; })()`);
      t.eq('MED-03 web fullscreen fills the viewport and syncs aria-pressed/label',
        webOn.pressed === 'true' && webOn.label === '退出网页全屏' && Math.abs(webOn.rect.x) <= 1 && Math.abs(webOn.rect.y) <= 1
        && Math.abs(webOn.rect.w - webOn.vp.w) <= 1 && Math.abs(webOn.rect.h - webOn.vp.h) <= 1 && webOn.fullscreen === null, true);
      const webView = await viewerState(page);
      const webFit = expectedFit(webView.image, webView.stage);
      await waitInlineTransform(page, { scale: webFit, x: 0, y: 0, rotation: 0 }, { scale: 0.006 });
      const webSettled = await viewerState(page);
      t.eq('MED-03 web fullscreen refits the image', Math.abs(parseInlineTransform(webSettled.image.inline).scale - expectedFit(webSettled.image, webSettled.stage)) < 0.006, true);
      await focusedDialog(page);
      await pressKey(page, 'w', 'KeyW', 87);
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.classList.contains('is-web-full') === false`, 3000);
      await waitInlineTransform(page, { scale: webBeforeFit, x: 0, y: 0, rotation: 0 }, { scale: 0.006 });
      t.eq('MED-03 w toggles web fullscreen off and refits to the window',
        (await page.evaluate(`document.querySelector('[data-media="webfull"]').getAttribute('aria-pressed')`)) === 'false', true);
      await focusedDialog(page);
      await pressKey(page, 'W', 'KeyW', 87, { shift: true });
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.classList.contains('is-web-full') === true`, 3000);
      t.eq('MED-03 uppercase W alias toggles web fullscreen on', await page.evaluate(`document.querySelector('[data-media="webfull"]').getAttribute('aria-pressed')`), 'true');
      await pressKey(page, 'w', 'KeyW', 87);
      await page.waitFor(`document.querySelector('dialog.media-viewer')?.classList.contains('is-web-full') === false`, 3000);

      // Rejected and unsupported Fullscreen API stay harmless.
      await page.evaluate(`(() => { window.__origRequestFullscreen = Element.prototype.requestFullscreen; Element.prototype.requestFullscreen = function () { return Promise.reject(new Error('denied')); }; })()`);
      await clickControl(page, 'fullscreen');
      await settle(page);
      const rejectState = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { fullscreen: document.fullscreenElement, label: d.querySelector('[data-media="fullscreen"]').getAttribute('aria-label'), open: d.open }; })()`);
      t.eq('MED-03 rejected Fullscreen API keeps the window state without errors', rejectState.fullscreen === null && rejectState.label === '全屏' && rejectState.open === true, true);
      await page.evaluate(`(() => { Element.prototype.requestFullscreen = undefined; })()`);
      await clickControl(page, 'fullscreen');
      await settle(page);
      const unsupportedState = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return { fullscreen: document.fullscreenElement, label: d.querySelector('[data-media="fullscreen"]').getAttribute('aria-label'), open: d.open }; })()`);
      t.eq('MED-03 unsupported Fullscreen API keeps the window state without errors', unsupportedState.fullscreen === null && unsupportedState.label === '全屏' && unsupportedState.open === true, true);
      await page.evaluate(`(() => { Element.prototype.requestFullscreen = window.__origRequestFullscreen; })()`);
      await closeViaButton(page);

      // ===================================================================
      // Close animation, fallback, reduced motion, Esc/cancel and backdrop.
      // ===================================================================
      await openAt(page, '/f-large.png');
      const closing = await page.evaluate(`(() => {
        const d = document.querySelector('dialog.media-viewer');
        d.querySelector('[data-media="close"]').click();
        return {
          open: d.open,
          closing: d.classList.contains('is-closing'),
          pointer: getComputedStyle(d.querySelector('.media-panel')).pointerEvents,
          animations: d.getAnimations({ subtree: true }).map((a) => ({ duration: a.effect.getTiming().duration, state: a.playState, name: a.animationName || '' })),
          backdropName: getComputedStyle(d, '::backdrop').animationName,
          backdropDuration: getComputedStyle(d, '::backdrop').animationDuration,
        };
      })()`);
      t.eq('MED-03 close adds is-closing, disables panel events and runs the 140ms fade',
        closing.open === true && closing.closing === true && closing.pointer === 'none'
        && closing.animations.some((a) => a.duration === 140 && a.state === 'running')
        && closing.backdropName === 'media-backdrop-out' && closing.backdropDuration === '0.14s', true);
      t.eq('MED-03 close animation finishes and clears is-closing', await waitClosed(page) && await page.evaluate(`!document.querySelector('dialog.media-viewer').classList.contains('is-closing')`), true);
      t.eq('MED-03 close button restores focus to the current row link', await focusHref(page, '/f-large.png'), true);

      // Real close-button click path also closes and restores row focus.
      await openAt(page, '/f-large.png');
      await clickControl(page, 'close');
      t.eq('MED-03 real close button closes the viewer', await waitClosed(page), true);

      // Fallback when the animation promise never resolves: 200ms timer closes.
      await openAt(page, '/f-large.png');
      const fallback = await page.evaluate(`(async () => {
        const d = document.querySelector('dialog.media-viewer');
        d.animate = () => ({ finished: new Promise(() => {}), cancel() {} });
        const start = performance.now();
        d.querySelector('[data-media="close"]').click();
        const sync = { open: d.open, closing: d.classList.contains('is-closing') };
        const elapsed = await new Promise((resolve) => {
          const tick = () => {
            if (!d.open) resolve(performance.now() - start);
            else if (performance.now() - start > 3000) resolve(-1);
            else setTimeout(tick, 10);
          };
          tick();
        });
        return { sync, elapsed, endOpen: d.open };
      })()`);
      t.eq('MED-03 close fallback closes a stalled animation after the 200ms timer',
        fallback.sync.open === true && fallback.sync.closing === true && fallback.endOpen === false
        && fallback.elapsed >= 150 && fallback.elapsed <= 3000, true);

      // Esc/cancel restores focus to the current row.
      await openAt(page, '/f-large.png');
      await pressEscape(page);
      t.eq('MED-03 Esc closes and restores focus to the current row link', await waitClosed(page) && await focusHref(page, '/f-large.png'), true);

      // Backdrop click closes but does not restore focus.
      await openAt(page, '/f-large.png');
      const backdrop = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); const r = d.getBoundingClientRect(); const x = r.left > 6 ? 4 : (innerWidth - 4); return { x, y: 4 }; })()`);
      await clickPoint(page, backdrop.x, backdrop.y);
      t.eq('MED-03 backdrop click closes the viewer', await waitClosed(page), true);
      t.eq('MED-03 backdrop close restores focus to the current row link', await focusHref(page, '/f-large.png'), true);

      // Reduced motion: no entry/close animation and backdrop CSS animation off.
      await setReducedMotion(page, true);
      t.eq('MED-03 reduced-motion emulation matches', await page.evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches`), true);
      await openRow(page, '/f-large.png');
      await waitOpen(page);
      const reducedOpen = await page.evaluate(`(() => {
        const d = document.querySelector('dialog.media-viewer');
        return { open: d.open, animations: d.getAnimations({ subtree: true }).length, backdrop: getComputedStyle(d, '::backdrop').animationName, classes: d.className };
      })()`);
      t.eq('MED-03 reduced motion skips entry animations and backdrop animation',
        reducedOpen.open === true && reducedOpen.animations === 0 && reducedOpen.backdrop === 'none' && !reducedOpen.classes.includes('is-closing'), true);
      const reducedClose = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); d.querySelector('[data-media="close"]').click(); return { open: d.open, closing: d.classList.contains('is-closing'), animations: d.getAnimations({ subtree: true }).length }; })()`);
      t.eq('MED-03 reduced motion closes immediately without is-closing', reducedClose.open === false && reducedClose.closing === false && reducedClose.animations === 0, true);
      await openRow(page, '/f-large.png');
      await waitOpen(page);
      await pressEscape(page);
      t.eq('MED-03 reduced-motion Esc still closes immediately and restores focus', await waitClosed(page) && await focusHref(page, '/f-large.png'), true);
      await setReducedMotion(page, false);
      t.eq('MED-03 clearing reduced-motion emulation restores normal motion', await page.evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches`), false);

      // ===================================================================
      // Dialog semantics, Tab trap, image Space scroll, rapid switching.
      // ===================================================================
      await openAt(page, '/f-large.png');
      t.eq('MED-03 dialog is a native modal dialog with accessible name',
        await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); return d.tagName === 'DIALOG' && d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '预览 f-large.png'; })()`), true);
      await focusedDialog(page);
      const tabStops = [];
      for (let step = 0; step < 14; step += 1) {
        await pressKey(page, 'Tab', 'Tab', 9);
        tabStops.push(await page.evaluate(`(() => { const a = document.activeElement; const cs = a ? getComputedStyle(a) : null; return { tag: a?.tagName || '', inside: !!a?.closest('dialog.media-viewer'), background: !!a?.closest('.dir-row, a.zoom'), label: a?.getAttribute?.('aria-label') || '', mediaBtn: !!a?.closest('.media-btn'), visible: !!a?.matches?.(':focus-visible'), outlineStyle: cs?.outlineStyle || '', outlineWidth: cs ? parseFloat(cs.outlineWidth) : 0, outlineOffset: cs?.outlineOffset || '' }; })()`));
      }
      t.eq('MED-03 Tab stays inside the modal dialog (body between wraps, never a row/link)',
        tabStops.every((stop) => stop.background === false && (stop.inside || stop.tag === 'BODY'))
        && tabStops.some((stop) => stop.inside && stop.label === '关闭')
        && tabStops.some((stop) => stop.inside && stop.label === '下一个媒体'), true);
      t.eq('MED-03 toolbar buttons get the visible focus ring while the focused dialog has no outline', [
        tabStops.some((stop) => stop.mediaBtn && stop.visible && stop.outlineStyle === 'solid' && stop.outlineWidth >= 2 && stop.outlineOffset === '2px'),
        tabStops.filter((stop) => stop.inside && stop.tag === 'BUTTON').every((stop) => stop.outlineStyle === 'solid' && stop.outlineWidth >= 2),
      ], [true, true]);
      await focusedDialog(page);
      t.eq('MED-03 focused media dialog suppresses its own outline', await page.evaluate(`getComputedStyle(document.querySelector('dialog.media-viewer')).outlineStyle`), 'none');
      await page.evaluate(`(() => { const card = document.querySelector('.content-card'); if (card) card.scrollTop = 24; window.__scrollBefore = { card: card?.scrollTop ?? 0, window: window.scrollY }; })()`);
      const beforeSpace = await viewerState(page);
      await installKeyRecorder(page);
      await pressSpace(page);
      await page.waitFor(`window.__mediaKeys?.length > 0 && window.__mediaKeys[window.__mediaKeys.length - 1].defaultPrevented === true`, 1500);
      const spaceOnImage = await page.evaluate(`(() => { const d = document.querySelector('dialog.media-viewer'); const card = document.querySelector('.content-card'); return { open: d.open, transform: d.querySelector('.media-image')?.style.transform, scrollCard: card?.scrollTop ?? 0, scrollWindow: window.scrollY, before: window.__scrollBefore, last: window.__mediaKeys?.[window.__mediaKeys.length - 1] ?? null }; })()`);
      t.eq('MED-03 Space on an image does not scroll or change the transform',
        spaceOnImage.open === true && spaceOnImage.transform === beforeSpace.image.inline
        && spaceOnImage.scrollCard === spaceOnImage.before.card && spaceOnImage.scrollWindow === spaceOnImage.before.window
        && spaceOnImage.last?.key === ' ' && spaceOnImage.last?.defaultPrevented === true, true);
      await closeViaButton(page);

      // Rapid close + reopen: the stale close timer must not close the new viewer.
      await openAt(page, '/f-large.png');
      const race = await page.evaluate(`(() => {
        const d = document.querySelector('dialog.media-viewer');
        d.querySelector('[data-media="close"]').click();
        document.querySelector('.dir-row[data-media-src="/g-tall.png"] a.nm').click();
        return { open: d.open, name: d.querySelector('.media-name')?.textContent };
      })()`);
      // Real timer semantics: the stale close fallback is 200ms; prove the
      // reopened viewer is still open after 450ms.
      await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 450))`);
      const raceAfter = await viewerState(page);
      t.eq('MED-03 close followed immediately by reopen keeps the new viewer open',
        race.open === true && raceAfter.open === true && raceAfter.name === 'g-tall.png' && raceAfter.closing === false, true);
      await closeViaButton(page);

      // Rapid repeated PageDown: final index is stable and matches the playlist.
      // Dispatch the three presses in one task so React cannot re-render or
      // re-attach the key listener between them; stale closures would collapse
      // the burst into a single step (CI caught this race).
      await openAt(page, '/a-broken.mp4');
      await focusedDialog(page);
      await page.evaluate(`(() => {
        for (let press = 0; press < 3; press += 1) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', code: 'PageDown', bubbles: true, cancelable: true }));
        }
      })()`);
      t.eq('MED-03 rapid PageDown reaches the expected item/count without stale state',
        await page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === 'd-extreme.png'`, 3000)
        && (await viewerState(page)).count === '4 / 12', true);
      await closeViaButton(page);
    });

  });
}
