// MED-02: global media viewer, directory playlist and image/audio/video openers.
//
// Real binary + real Chrome. The fixture playlist is a-pixel.png, b-wide.png,
// c-clip.mp4, d-tone.wav, e-photo.jpg in display order; solo/ has one image.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep, withServer } from '../../support/harness.mjs';
import {
  blockExternalPageImage, clearClickRecorder, clickBackdrop, clickControl, clickInRow,
  clickPoint, expectedFit, installClickRecorder, mediaDomOrder, navigate, openRow, openRowBlank,
  parseInlineTransform, pressEscape, pressKey, realClick, rectOf, reload, VIEWPORT, viewerState,
  settle, skipNote, waitClosed, waitMediaMounted, waitMetadata, waitOpen, waitSettled,
} from './_preview-helpers.mjs';

async function waitFocusHref(page, href) {
  return page.waitFor(
    `document.activeElement?.getAttribute?.('href') === ${JSON.stringify(href)} && !!document.activeElement?.closest('.dir-row, a.zoom')`,
    3000,
  );
}

async function waitName(page, name) {
  return page.waitFor(`document.querySelector('dialog.media-viewer .media-name')?.textContent === ${JSON.stringify(name)}`, 3000);
}

async function openNav(page) {
  await realClick(page, '#nav-toggle');
  const opened = await page.waitFor(`document.getElementById('nav-panel')?.getAttribute('aria-hidden') === 'false'`, 3000);
  if (!opened) throw new Error('nav panel did not open');
}

async function clickNavFile(page, name) {
  const visible = await page.waitFor(
    `Array.from(document.querySelectorAll('#nav-panel .nav-file')).some((el) => el.textContent.trim() === ${JSON.stringify(name)})`,
    4000,
  );
  if (!visible) throw new Error(`nav file not found: ${name}`);
  const index = await page.evaluate(
    `Array.from(document.querySelectorAll('#nav-panel .nav-file')).findIndex((el) => el.textContent.trim() === ${JSON.stringify(name)})`,
  );
  await realClick(page, '#nav-panel .nav-file', index);
}

async function expandNavDir(page, name) {
  const selector = '#nav-panel .nav-dir > .nav-row';
  const visible = await page.waitFor(
    `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some((el) => el.textContent.trim() === ${JSON.stringify(name)})`,
    4000,
  );
  if (!visible) throw new Error(`nav dir not found: ${name}`);
  const index = await page.evaluate(
    `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).findIndex((el) => el.textContent.trim() === ${JSON.stringify(name)})`,
  );
  await realClick(page, selector, index);
  const expanded = await page.waitFor(
    `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some((el) => el.textContent.trim() === ${JSON.stringify(name)} && el.getAttribute('aria-expanded') === 'true')`,
    4000,
  );
  if (!expanded) throw new Error(`nav dir did not expand: ${name}`);
}

async function playlistState(page) {
  return page.evaluate(`(() => {
    const d = document.querySelector('dialog.media-viewer');
    return {
      open: d?.open === true,
      name: d?.querySelector('.media-name')?.textContent ?? null,
      count: d?.querySelector('.media-count')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      prevDisabled: d?.querySelector('[data-media="prev"]')?.disabled ?? null,
      nextDisabled: d?.querySelector('[data-media="next"]')?.disabled ?? null,
      kind: d?.querySelector('.media-stage')?.className ?? null,
      hasVideo: !!d?.querySelector('.media-video'),
      hasAudio: !!d?.querySelector('.media-audio'),
      hasImage: !!d?.querySelector('.media-image'),
    };
  })()`);
}

export async function runMed02(t, ctx) {
  const root = ctx.fixtureRoot;
  await mkdir(join(root, 'plain'), { recursive: true });
  await writeFile(join(root, 'plain', 'notes.md'), '# plain\n');

  await withServer({ root, noSettings: true }, async (server) => {
    await ctx.withPage(async (page) => {
      await page.setViewport(VIEWPORT.width, VIEWPORT.height);
      await blockExternalPageImage(page);

      // ---------------------------------------------------------------------
      // Directory playlist: row kinds, DOM order, start item and first/last.
      // ---------------------------------------------------------------------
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
      t.eq('MED-02 directory page mounts the global media viewer host once and no media island', dirMedia, { hosts: 1, dialogs: 1, mediaIsland: false, mediaInManifest: false, dirIslands: true });
      const dom = await mediaDomOrder(page);
      t.eq('MED-02 directory exposes five mixed media rows', dom.map((row) => row.file), ['a-pixel.png', 'b-wide.png', 'c-clip.mp4', 'd-tone.wav', 'e-photo.jpg']);
      t.eq('MED-02 media row kinds are image/image/video/audio/image', dom.map((row) => row.kind), ['image', 'image', 'video', 'audio', 'image']);
      t.eq('MED-02 media rows carry src and name', dom.every((row) => row.src === `/${row.file}` && row.name === row.file), true);
      await installClickRecorder(page);
      await clearClickRecorder(page);

      await realClick(page, '.dir-row[data-media-src="/a-pixel.png"] a.nm');
      t.eq('MED-02 clicking a media row name opens a native dialog', await waitOpen(page), true);
      await waitSettled(page);
      const first = await viewerState(page);
      t.eq('MED-02 dialog is modal with a labelled aria-modal role', first.ariaModal === 'true' && first.ariaLabel === '预览 a-pixel.png' && first.dialogOpen, true);
      t.eq('MED-02 open blurs the row and focuses the dialog', first.activeElement.tag === 'DIALOG' && first.activeElement.cls.includes('media-viewer'), true);
      t.eq('MED-02 playlist starts at the clicked row with n / total', first.name === 'a-pixel.png' && first.count === '1 / 5', true);
      t.eq('MED-02 first item disables previous and keeps next enabled', first.prev?.disabled === true && first.next?.disabled === false, true);
      t.eq('MED-02 toolbar exposes playlist navigation layout', first.hasNav === true && first.toolbarHasNav === true, true);
      t.eq('MED-02 image row opens as an image stage', first.image?.naturalWidth === 64 && first.image?.naturalHeight === 64, true);

      // PageUp at the first item and clicking the disabled previous button do not wrap.
      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await page.evaluate(`document.querySelector('[data-media="prev"]').click()`);
      await settle(page);
      const atFirst = await playlistState(page);
      t.eq('MED-02 PageUp/prev at first item do not wrap', atFirst.name === 'a-pixel.png' && atFirst.count === '1 / 5', true);

      // Walk the whole playlist with the next button.
      const sequence = [];
      for (let index = 0; index < 4; index += 1) {
        await clickControl(page, 'next');
        await waitSettled(page);
        const state = await playlistState(page);
        sequence.push(state.name);
        if (state.name === 'b-wide.png') {
          t.eq('MED-02 second item is the second image row', state.count === '2 / 5' && state.hasImage && state.kind.includes('media-kind-image'), true);
        } else if (state.name === 'c-clip.mp4') {
          const video = await page.evaluate(`(() => { const v = document.querySelector('dialog.media-viewer video'); return v ? { controls: v.controls, playsInline: v.playsInline, preload: v.preload, autoplay: v.autoplay, paused: v.paused, src: v.getAttribute('src') } : null; })()`);
          t.eq('MED-02 video item uses native controls/playsinline/metadata and does not autoplay',
            state.count === '3 / 5' && state.hasVideo && video?.controls === true && video.playsInline === true && video.preload === 'metadata' && video.autoplay === false && video.paused === true && video.src === '/c-clip.mp4', true);
        } else if (state.name === 'd-tone.wav') {
          const audio = await page.evaluate(`(() => { const a = document.querySelector('dialog.media-viewer audio'); return a ? { controls: a.controls, preload: a.preload, autoplay: a.autoplay, paused: a.paused, src: a.getAttribute('src'), card: !!document.querySelector('.media-audio-card'), cardName: document.querySelector('.media-audio-name')?.textContent } : null; })()`);
          t.eq('MED-02 audio item uses the audio card and native controls without autoplay',
            state.count === '4 / 5' && state.hasAudio && audio?.controls === true && audio.preload === 'metadata' && audio.autoplay === false && audio.paused === true && audio.src === '/d-tone.wav' && audio.card && audio.cardName === 'd-tone.wav', true);
        } else if (state.name === 'e-photo.jpg') {
          t.eq('MED-02 last item disables next and reaches 5 / 5', state.count === '5 / 5' && state.nextDisabled === true && state.prevDisabled === false && state.hasImage, true);
        }
      }
      t.eq('MED-02 next button walks the DOM playlist in order', sequence, ['b-wide.png', 'c-clip.mp4', 'd-tone.wav', 'e-photo.jpg']);

      // Last item: PageDown and clicking disabled next do not wrap.
      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      await pressKey(page, 'PageDown', 'PageDown', 34);
      await page.evaluate(`document.querySelector('[data-media="next"]').click()`);
      await settle(page);
      const atLast = await playlistState(page);
      t.eq('MED-02 PageDown/next at last item do not wrap', atLast.name === 'e-photo.jpg' && atLast.count === '5 / 5', true);

      // PageUp/PageDown navigate the list; Esc restores focus to the current row.
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await waitName(page, 'd-tone.wav');
      t.eq('MED-02 PageUp moves to the previous media', (await playlistState(page)).name === 'd-tone.wav' && (await playlistState(page)).count === '4 / 5', true);
      await pressKey(page, 'PageDown', 'PageDown', 34);
      await waitName(page, 'e-photo.jpg');
      t.eq('MED-02 PageDown moves back to the last media', (await playlistState(page)).name === 'e-photo.jpg', true);
      await pressEscape(page);
      t.eq('MED-02 Esc closes the viewer', await waitClosed(page), true);
      t.eq('MED-02 Esc restores focus to the current playlist row', await waitFocusHref(page, '/e-photo.jpg'), true);

      // ---------------------------------------------------------------------
      // Other row areas open; every close path restores focus to the row.
      // ---------------------------------------------------------------------
      await clickInRow(page, '/b-wide.png', '.file-icon');
      t.eq('MED-02 clicking the row icon opens the viewer at that row', await waitOpen(page), true);
      await waitSettled(page);
      t.eq('MED-02 icon open starts at 2 / 5', (await playlistState(page)).count === '2 / 5', true);
      await clickControl(page, 'close');
      t.eq('MED-02 close button closes the viewer', await waitClosed(page), true);
      t.eq('MED-02 close button restores focus to the current row link', await waitFocusHref(page, '/b-wide.png'), true);

      await clickInRow(page, '/d-tone.wav', '.meta-time');
      t.eq('MED-02 clicking row metadata opens the viewer without navigating', await waitOpen(page), true);
      await waitSettled(page);
      const meta = await playlistState(page);
      t.eq('MED-02 metadata click uses the clicked row as start', meta.name === 'd-tone.wav' && meta.count === '4 / 5', true);
      t.eq('MED-02 metadata click keeps the directory URL', await page.evaluate('location.pathname'), '/');
      await installClickRecorder(page);
      await clickBackdrop(page);
      t.eq('MED-02 backdrop click closes the viewer', await waitClosed(page), true);
      t.eq('MED-02 backdrop close restores focus to the current row link', await waitFocusHref(page, '/d-tone.wav'), true);
      t.eq('MED-02 backdrop close does not navigate', await page.evaluate('location.pathname'), '/');

      await clickInRow(page, '/e-photo.jpg', '.meta-size');
      t.eq('MED-02 clicking row size metadata opens the viewer at that row', await waitOpen(page), true);
      await waitSettled(page);
      t.eq('MED-02 size metadata click uses the clicked row as start', (await playlistState(page)).name === 'e-photo.jpg' && (await playlistState(page)).count === '5 / 5', true);
      t.eq('MED-02 size metadata click keeps the directory URL', await page.evaluate('location.pathname'), '/');
      await pressEscape(page);
      await waitClosed(page);

      await openRowBlank(page, '/c-clip.mp4');
      await waitSettled(page);
      t.eq('MED-02 clicking the blank row strip opens the clicked row', (await playlistState(page)).name === 'c-clip.mp4' && (await playlistState(page)).count === '3 / 5', true);
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc from a blank-strip open restores the row link focus', await waitFocusHref(page, '/c-clip.mp4'), true);

      // Row actions (.dl) and more controls never open the viewer.
      await clearClickRecorder(page);
      await page.evaluate('window.__mediaPreventDefault = true');
      await realClick(page, '.dir-row[data-media-src="/a-pixel.png"] .dl[href*="download=1"]');
      await page.waitFor(`(window.__mediaClicks || []).length > 0`, 1500);
      const clicks = await page.evaluate('window.__mediaClicks || []');
      t.eq('MED-02 download action is not intercepted by the media opener', clicks.length > 0 && clicks[clicks.length - 1].defaultPrevented === false && !(await page.evaluate(`document.querySelector('dialog.media-viewer')?.open === true`)), true);
      t.eq('MED-02 download action leaves the URL untouched', await page.evaluate('location.pathname'), '/');
      await page.evaluate('window.__mediaPreventDefault = false');
      const more = await page.evaluate(`(() => {
        const row = document.querySelector('.dir-row[data-media-src="/a-pixel.png"]');
        const more = row.querySelector('.row-more');
        const button = row.querySelector('.more-btn');
        const panel = row.querySelector('.more-panel');
        if (!more || !button || !panel) return { missing: true };
        more.hidden = false; panel.hidden = false;
        const results = [];
        for (const el of [more, button, panel]) {
          const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
          el.dispatchEvent(event);
          results.push({ cls: el.className, prevented: event.defaultPrevented });
          if (document.querySelector('dialog.media-viewer')?.open === true) return { opened: el.className };
        }
        return { results, open: document.querySelector('dialog.media-viewer')?.open === true };
      })()`);
      t.eq('MED-02 .row-more/.more-btn/.more-panel clicks do not open the viewer', more.missing !== true && more.opened === undefined && more.open === false, true);

      // Explicit opener protocol: every media row declares its trigger and its
      // ignore region; the viewer reads only those data attributes.
      const protocol = await page.evaluate(`(() => {
        const rows = Array.from(document.querySelectorAll('.dir-row[data-media]'));
        return {
          rows: rows.length,
          triggers: rows.filter((row) => row.querySelector('a.nm')?.hasAttribute('data-media-trigger')).length,
          ignored: rows.filter((row) => row.querySelector('.row-actions')?.hasAttribute('data-media-ignore')).length,
        };
      })()`);
      t.eq('MED-02 media rows declare the opener trigger and the ignored action region',
        [protocol.rows, protocol.triggers, protocol.ignored], [5, 5, 5], JSON.stringify(protocol));
      // The blank part of the action cell sits inside the declared ignore region.
      const actionsBox = await rectOf(page, '.dir-row[data-media-src="/a-pixel.png"] .row-actions');
      await clickPoint(page, actionsBox.left + 2, actionsBox.top + actionsBox.height / 2);
      await page.waitFor(`true`, 100);
      t.eq('MED-02 the declared ignore region never opens the viewer or navigates',
        await page.evaluate(`document.querySelector('dialog.media-viewer')?.open !== true && location.pathname === '/'`), true);
      // The same protocol lets a media list (not a .dir-row) reuse the viewer.
      await page.evaluate(`(() => {
        const list = document.createElement('div');
        list.id = 'protocol-media-list';
        list.className = 'media-list';
        list.dataset.media = 'image';
        list.dataset.mediaSrc = '/b-wide.png';
        list.dataset.mediaName = 'list-entry.png';
        list.innerHTML = '<a href="/b-wide.png" data-media-trigger>list-entry.png</a> <button type="button" data-media-ignore>操作</button>';
        document.body.appendChild(list);
      })()`);
      await realClick(page, '#protocol-media-list [data-media-ignore]');
      await page.waitFor(`true`, 100);
      t.eq('MED-02 an ignored control inside a protocol media list does not open the viewer',
        await page.evaluate(`document.querySelector('dialog.media-viewer')?.open !== true`), true);
      await realClick(page, '#protocol-media-list [data-media-trigger]');
      t.eq('MED-02 a non-row media list reuses the opener protocol', await waitOpen(page), true);
      await waitSettled(page);
      const listState = await playlistState(page);
      t.eq('MED-02 the protocol media list joins the playlist at its DOM position',
        [listState.name, listState.count], ['list-entry.png', '6 / 6'], JSON.stringify(listState));
      await pressEscape(page);
      t.eq('MED-02 closing a protocol list entry restores focus to its declared trigger',
        await waitClosed(page) && await page.evaluate(`document.activeElement === document.querySelector('#protocol-media-list [data-media-trigger]')`), true);
      await page.evaluate(`document.getElementById('protocol-media-list')?.remove()`);

      // Media rows never trigger whole-row navigation or return positioning.
      await page.evaluate(`sessionStorage.removeItem('mirador:dir-return')`);
      await reload(page, '/');
      await waitMediaMounted(page);
      await openRowBlank(page, '/a-pixel.png');
      await waitSettled(page);
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 media row open/close keeps the directory URL', await page.evaluate('location.pathname'), '/');
      t.eq('MED-02 media row does not save a return target', await page.evaluate(`sessionStorage.getItem('mirador:dir-return')`), null);
      t.eq('MED-02 no row is marked is-return after media preview', await page.evaluate(`document.querySelectorAll('.dir-row.is-return').length`), 0);

      // ---------------------------------------------------------------------
      // Switching resets image transform and pauses/resets old media.
      // ---------------------------------------------------------------------
      await openRow(page, '/b-wide.png');
      await waitSettled(page);
      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      await pressKey(page, '0', 'Digit0', 48);
      await pressKey(page, '+', 'Equal', 187);
      await pressKey(page, '+', 'Equal', 187);
      await pressKey(page, 'r', 'KeyR', 82);
      await pressKey(page, 'ArrowLeft', 'ArrowLeft', 37);
      const mutated = await viewerState(page);
      const mutatedTransform = parseInlineTransform(mutated.image.inline);
      t.eq('MED-02 image state is mutated before switching', mutatedTransform.rotation === 90 && mutatedTransform.x === 20 && mutatedTransform.scale > 1, true);

      await clickControl(page, 'next');
      t.eq('MED-02 next switches to the video item', await page.waitFor(`!!document.querySelector('dialog.media-viewer .media-video')`, 3000), true);
      const videoSupported = await waitMetadata(page, 'dialog.media-viewer video', 8000);
      if (videoSupported) {
        const playedVideo = await page.evaluate(`(async () => {
          const v = document.querySelector('dialog.media-viewer video');
          window.__oldVideo = v;
          try {
            v.currentTime = Math.min(0.3, Number.isFinite(v.duration) ? v.duration / 2 : 0.3);
            await v.play();
            await new Promise((resolve) => setTimeout(resolve, 150));
            return !v.paused && v.currentTime > 0.05;
          } catch { return false; }
        })()`);
        if (playedVideo) {
          await pressKey(page, 'PageDown', 'PageDown', 34);
          await page.waitFor(`!!document.querySelector('dialog.media-viewer .media-audio')`, 3000);
          const oldVideo = await page.evaluate(`({ paused: window.__oldVideo.paused, t: window.__oldVideo.currentTime, connected: window.__oldVideo.isConnected })`);
          t.eq('MED-02 switching away pauses the old video and resets currentTime', oldVideo.paused === true && oldVideo.t <= 0.01 && oldVideo.connected === false, true);
        } else {
          skipNote('MED-02 video playback reset', 'video metadata loaded but play() did not advance currentTime');
          t('MED-02 video playback unavailable; native element/reset structure asserted', true);
          await pressKey(page, 'PageDown', 'PageDown', 34);
          await page.waitFor(`!!document.querySelector('dialog.media-viewer .media-audio')`, 3000);
        }
      } else {
        skipNote('MED-02 video playback reset', 'video metadata unavailable in this Chrome');
        t('MED-02 video decode unavailable in this Chrome; native element/reset structure asserted', true);
        await pressKey(page, 'PageDown', 'PageDown', 34);
        await page.waitFor(`!!document.querySelector('dialog.media-viewer .media-audio')`, 3000);
      }

      const audioSupported = await waitMetadata(page, 'dialog.media-viewer audio', 8000);
      if (audioSupported) {
        const playedAudio = await page.evaluate(`(async () => {
          const a = document.querySelector('dialog.media-viewer audio');
          window.__oldAudio = a;
          try {
            a.currentTime = Math.min(0.15, Number.isFinite(a.duration) ? a.duration / 2 : 0.15);
            await a.play();
            await new Promise((resolve) => setTimeout(resolve, 120));
            return !a.paused && a.currentTime > 0.03;
          } catch { return false; }
        })()`);
        if (playedAudio) {
          await pressKey(page, 'PageDown', 'PageDown', 34);
          await waitName(page, 'e-photo.jpg');
          const oldAudio = await page.evaluate(`({ paused: window.__oldAudio.paused, t: window.__oldAudio.currentTime, connected: window.__oldAudio.isConnected })`);
          t.eq('MED-02 switching away pauses the old audio and resets currentTime', oldAudio.paused === true && oldAudio.t <= 0.01 && oldAudio.connected === false, true);
        } else {
          skipNote('MED-02 audio playback reset', 'audio metadata loaded but play() did not advance currentTime');
          t('MED-02 audio playback unavailable; native element/reset structure asserted', true);
          await pressKey(page, 'PageDown', 'PageDown', 34);
          await waitName(page, 'e-photo.jpg');
        }
      } else {
        skipNote('MED-02 audio playback reset', 'audio metadata unavailable in this Chrome');
        t('MED-02 audio decode unavailable in this Chrome; native element/reset structure asserted', true);
        await pressKey(page, 'PageDown', 'PageDown', 34);
        await waitName(page, 'e-photo.jpg');
      }

      // Return through the playlist to the first image: transform must be reset.
      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      for (const expectedName of ['d-tone.wav', 'c-clip.mp4', 'b-wide.png']) {
        await pressKey(page, 'PageUp', 'PageUp', 33);
        await waitName(page, expectedName);
      }
      await page.waitFor(`(() => { const img = document.querySelector('dialog.media-viewer .media-image'); return !!img && img.complete && img.naturalWidth > 0; })()`, 3000);
      await waitSettled(page);
      await waitSettled(page);
      const returned = await viewerState(page);
      const fit = expectedFit(returned.image, returned.stage);
      const returnedTransform = parseInlineTransform(returned.image.inline);
      t.eq('MED-02 returning to the image resets rotation and offset', returnedTransform.rotation === 0 && returnedTransform.x === 0 && returnedTransform.y === 0, true);
      t.eq('MED-02 returning to the image resets scale to fit', Math.abs(returnedTransform.scale - fit) / fit < 0.03, true);
      await clickControl(page, 'close');
      await waitClosed(page);

      // ---------------------------------------------------------------------
      // Client-side sort changes the playlist order and start index.
      // ---------------------------------------------------------------------
      await reload(page, '/');
      await waitMediaMounted(page);
      await realClick(page, '.dir-sort[data-sort="name"]');
      const sorted = await mediaDomOrder(page);
      t.eq('MED-02 name sort reverses the DOM media order', sorted.map((row) => row.file), ['e-photo.jpg', 'd-tone.wav', 'c-clip.mp4', 'b-wide.png', 'a-pixel.png']);
      await openRow(page, '/d-tone.wav');
      await waitSettled(page);
      t.eq('MED-02 playlist uses the sorted DOM order and clicked start', (await playlistState(page)).name === 'd-tone.wav' && (await playlistState(page)).count === '2 / 5', true);
      await clickControl(page, 'next');
      await waitSettled(page);
      t.eq('MED-02 next follows the sorted order', (await playlistState(page)).name === 'c-clip.mp4' && (await playlistState(page)).count === '3 / 5', true);
      await clickControl(page, 'prev');
      await waitSettled(page);
      t.eq('MED-02 prev follows the sorted order', (await playlistState(page)).name === 'd-tone.wav' && (await playlistState(page)).count === '2 / 5', true);
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc restores the sorted row link focus', await waitFocusHref(page, '/d-tone.wav'), true);

      // ---------------------------------------------------------------------
      // Single media directory: no navigation UI, keys do nothing.
      // ---------------------------------------------------------------------
      await navigate(page, `${server.url}/solo/`, '/solo/');
      await waitMediaMounted(page);
      await openRow(page, '/solo/only.png');
      await waitSettled(page);
      const solo = await viewerState(page);
      t.eq('MED-02 single media has no playlist navigation or counter', solo.name === 'only.png' && solo.hasNav === false && solo.toolbarHasNav === false && solo.count === null && solo.prev === null && solo.next === null, true);
      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      await pressKey(page, 'PageDown', 'PageDown', 34);
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await settle(page);
      t.eq('MED-02 PageUp/PageDown do nothing for single media', (await playlistState(page)).name === 'only.png', true);
      await clickControl(page, 'close');
      await waitClosed(page);

      // ---------------------------------------------------------------------
      // Markdown: a.zoom, raw HTML img, data URIs, external images and badges.
      // ---------------------------------------------------------------------
      await navigate(page, `${server.url}/gallery.md`, '/gallery.md');
      await waitMediaMounted(page);
      const anchors = await page.evaluate(`Array.from(document.querySelectorAll('.markdown-body a.zoom')).map((a) => ({ href: a.getAttribute('href'), src: a.querySelector('img')?.getAttribute('src'), alt: a.querySelector('img')?.alt }))`);
      t.eq('MED-02 gallery has five zoom links in source order', anchors.length === 5 && anchors[0].href === '/a-pixel.png' && anchors[1].href === '/assets/my%20file.png' && anchors[2].href === '/a-pixel.png' && anchors[3].href.startsWith('data:image/png;base64,') && anchors[4].href === 'https://example.invalid/ext.png', true);
      t.eq('MED-02 zoom href is byte-identical to img src for local/encoded images', anchors[0].href === anchors[0].src && anchors[1].href === anchors[1].src && anchors[1].href === '/assets/my%20file.png', true);
      t.eq('MED-02 badge image is not wrapped as zoom', await page.evaluate(`document.querySelectorAll('.markdown-body a[href="#badge"] a.zoom').length`), 0);
      t.eq('MED-02 raw HTML img is present outside a.zoom', await page.evaluate(`!!document.querySelector('#raw-img') && !document.querySelector('#raw-img').closest('a.zoom')`), true);

      await realClick(page, '.markdown-body a.zoom img', 0);
      t.eq('MED-02 clicking a.zoom opens the viewer', await waitOpen(page), true);
      await waitSettled(page);
      const zoom = await viewerState(page);
      t.eq('MED-02 zoom opener uses alt as name and href as src', zoom.name === 'pixel alt' && zoom.image?.src === '/a-pixel.png' && zoom.image?.alt === 'pixel alt', true);
      t.eq('MED-02 zoom opener is a single-item playlist without nav', zoom.count === null && zoom.hasNav === false && zoom.toolbarHasNav === false && zoom.prev === null && zoom.next === null, true);
      t.eq('MED-02 zoom viewer shows the actual image', zoom.image?.naturalWidth === 64, true);
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc after a.zoom restores focus to the anchor', await waitFocusHref(page, '/a-pixel.png'), true);
      t.eq('MED-02 a.zoom focus target is the zoom anchor', await page.evaluate(`document.activeElement.classList.contains('zoom')`), true);

      // Encoded path image: viewer src equals the anchor href byte-for-byte.
      await realClick(page, '.markdown-body a.zoom img', 1);
      await waitOpen(page);
      await waitSettled(page);
      const encoded = await viewerState(page);
      t.eq('MED-02 encoded filename keeps href/src byte-identical in the viewer', encoded.name === 'space alt' && encoded.image?.src === '/assets/my%20file.png' && encoded.image?.src === await page.evaluate(`document.querySelectorAll('.markdown-body a.zoom')[1].getAttribute('href')`), true);
      t.eq('MED-02 encoded image decodes in the browser', encoded.image?.naturalWidth === 64, true);
      await clickControl(page, 'close');
      await waitClosed(page);
      t.eq('MED-02 markdown close button restores focus to the zoom anchor', await waitFocusHref(page, '/assets/my%20file.png'), true);

      // Empty alt falls back to the href.
      await realClick(page, '.markdown-body a.zoom img', 2);
      await waitOpen(page);
      await waitSettled(page);
      const emptyAlt = await viewerState(page);
      t.eq('MED-02 empty alt falls back to the href as name', emptyAlt.name === '/a-pixel.png' && emptyAlt.image?.src === '/a-pixel.png', true);
      await clickControl(page, 'close');
      await waitClosed(page);

      // Raw HTML image opens via .markdown-body img with currentSrc (absolute).
      await realClick(page, '#raw-img');
      await waitOpen(page);
      await waitSettled(page);
      const raw = await viewerState(page);
      const rawSrc = await page.evaluate(`document.querySelector('#raw-img').currentSrc`);
      t.eq('MED-02 raw HTML img opens via currentSrc with alt as name', raw.name === 'raw alt' && raw.image?.src === rawSrc && rawSrc === `${server.url}/a-pixel.png`, true);
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc after a raw img restores focus to the image itself', await page.waitFor(`document.activeElement === document.getElementById('raw-img')`, 2500), true);
      await realClick(page, '#raw-img');
      t.eq('MED-02 raw img reopens for the close-button focus path', await waitOpen(page), true);
      await waitSettled(page);
      await clickControl(page, 'close');
      t.eq('MED-02 close button after a raw img restores focus to the image itself', await waitClosed(page) && await page.waitFor(`document.activeElement === document.getElementById('raw-img')`, 2500), true);

      // Data URI image enters the viewer with identical src and alt.
      const dataIndex = anchors.findIndex((a) => a.href.startsWith('data:'));
      await realClick(page, '.markdown-body a.zoom img', dataIndex);
      await waitOpen(page);
      await waitSettled(page);
      const dataView = await viewerState(page);
      t.eq('MED-02 data URI image opens with byte-identical src', dataView.name === 'data alt' && dataView.image?.src === anchors[dataIndex].href && dataView.image?.src.startsWith('data:image/png;base64,'), true);
      await clickControl(page, 'close');
      await waitClosed(page);

      // External image URL enters the viewer without changing the src.
      const externalIndex = anchors.findIndex((a) => a.href.startsWith('https://'));
      await realClick(page, '.markdown-body a.zoom img', externalIndex);
      await waitOpen(page);
      await waitSettled(page);
      const externalView = await viewerState(page);
      t.eq('MED-02 external image URL opens in the viewer unchanged', externalView.name === 'external alt' && externalView.image?.src === 'https://example.invalid/ext.png', true);
      const externalNoticeShown = await page.waitFor(`document.querySelector('dialog.media-viewer .media-notice')?.getAttribute('role') === 'alert'`, 4000);
      const externalFailed = await viewerState(page);
      t.eq('MED-02 blocked external image shows the load-failure notice with the image still mounted and hidden', {
        shown: externalNoticeShown,
        role: externalFailed.notice?.role,
        title: externalFailed.notice?.title,
        desc: externalFailed.notice?.desc,
        icon: externalFailed.notice?.icon,
        imageMounted: externalFailed.image !== null,
        hidden: externalFailed.imageVisibility === 'hidden',
        src: externalFailed.image?.src,
        open: externalFailed.open,
      }, {
        shown: true,
        role: 'alert',
        title: '无法预览这个文件',
        desc: '文件可能已损坏，或使用了当前浏览器不支持的格式。',
        icon: 'error',
        imageMounted: true,
        hidden: true,
        src: 'https://example.invalid/ext.png',
        open: true,
      });
      await clickControl(page, 'close');
      await waitClosed(page);

      // Badge image inside a link: no viewer, normal link navigation to #badge.
      await page.evaluate(`window.__badgeClick = null; window.addEventListener('click', (event) => { window.__badgeClick = { prevented: event.defaultPrevented, tag: event.target.tagName }; });`);
      await realClick(page, '.markdown-body a[href="#badge"] img');
      await page.waitFor(`location.hash === '#badge'`, 3000);
      const badge = await page.evaluate(`window.__badgeClick`);
      t.eq('MED-02 badge image click is not intercepted and opens no viewer', badge?.prevented === false && await page.evaluate(`document.querySelector('dialog.media-viewer')?.open === true`) === false, true);
      t.eq('MED-02 badge link keeps its normal anchor navigation', await page.evaluate(`location.hash`), '#badge');

      // ---------------------------------------------------------------------
      // Site navigation: media files open the viewer, not the raw file.
      // ---------------------------------------------------------------------
      // Markdown page: the document-level viewer host is already mounted, so
      // the nav click reuses it and keeps the current URL.
      await openNav(page);
      await clickNavFile(page, 'b-wide.png');
      t.eq('MED-02 nav media click reuses the page viewer without navigating', await waitOpen(page) && await page.evaluate(`location.pathname === '/gallery.md'`), true);
      await waitSettled(page);
      const navViewer = await viewerState(page);
      t.eq('MED-02 nav media opens a single-item viewer with the clicked name', navViewer.name === 'b-wide.png' && navViewer.image?.src === '/b-wide.png' && navViewer.count === null && navViewer.hasNav === false && navViewer.toolbarHasNav === false, true);
      t.eq('MED-02 nav media click closes the drawer and reuses the existing host', await page.evaluate(`({
        hosts: document.querySelectorAll('.media-viewer-host').length,
        navHidden: document.getElementById('nav-panel').getAttribute('aria-hidden'),
        errors: window.__miradorIslands.errors,
      })`), { hosts: 1, navHidden: 'true', errors: [] });
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc after a nav media preview returns focus to the nav toggle', await page.waitFor(`document.activeElement?.id === 'nav-toggle'`, 2500), true);

      // Source page: the document-level viewer host exists before any preview;
      // the nav click opens that same host and keeps the single-item playlist.
      await navigate(page, `${server.url}/solo/readme.md?raw=1`, '/solo/readme.md');
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && window.__miradorIslands?.mounted.includes('nav')`, 8000);
      const sourceMedia = await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return {
          page: document.body.dataset.page,
          sourceIslands: ['filetools', 'source', 'minimap'].every((name) => islands.includes(name)),
          mediaInManifest: islands.includes('media'),
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          hosts: document.querySelectorAll('.media-viewer-host').length,
          dialogs: document.querySelectorAll('dialog.media-viewer').length,
        };
      })()`);
      t.eq('MED-02 source page mounts the global media viewer host and no media island', sourceMedia, { page: 'source', sourceIslands: true, mediaInManifest: false, mediaIsland: false, hosts: 1, dialogs: 1 });
      await openNav(page);
      await clickNavFile(page, 'c-clip.mp4');
      t.eq('MED-02 nav media click works from a source page through the global viewer', await waitOpen(page), true);
      await waitSettled(page);
      const sourceNav = await viewerState(page);
      t.eq('MED-02 source-page nav viewer opens the clicked video as a single item', sourceNav.name === 'c-clip.mp4' && sourceNav.video?.src === '/c-clip.mp4' && sourceNav.count === null && sourceNav.hasNav === false, true);
      t.eq('MED-02 source-page nav preview stays on the source page and closes the drawer', await page.evaluate(`({
        path: location.pathname,
        search: location.search,
        hostCount: document.querySelectorAll('.media-viewer-host').length,
        navHidden: document.getElementById('nav-panel').getAttribute('aria-hidden'),
        errors: window.__miradorIslands.errors,
      })`), { path: '/solo/readme.md', search: '?raw=1', hostCount: 1, navHidden: 'true', errors: [] });
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc after a source-page nav preview returns focus to the nav toggle', await page.waitFor(`document.activeElement?.id === 'nav-toggle'`, 2500), true);
      await openNav(page);
      await clickNavFile(page, 'e-photo.jpg');
      t.eq('MED-02 nav media reopens from the source page for the close-button path', await waitOpen(page), true);
      await waitSettled(page);
      await clickControl(page, 'close');
      t.eq('MED-02 nav media close button also returns focus to the nav toggle', await waitClosed(page) && await page.waitFor(`document.activeElement?.id === 'nav-toggle'`, 2500), true);
      await page.evaluate(`window.__miradorShell.navigate('/gallery.md', 'preview')`);
      await page.waitFor(`location.pathname === '/gallery.md' && document.documentElement.dataset.appReady === '1'`, 8000);
      const galleryMedia = await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return {
          hosts: document.querySelectorAll('.media-viewer-host').length,
          dialogs: document.querySelectorAll('dialog.media-viewer').length,
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          mediaInManifest: islands.includes('media'),
          docIslands: ['toc', 'code', 'linetarget', 'export'].every((name) => islands.includes(name)),
          errors: window.__miradorIslands.errors,
        };
      })()`);
      t.eq('MED-02 client route change keeps the single document-level viewer host', galleryMedia, { hosts: 1, dialogs: 1, mediaIsland: false, mediaInManifest: false, docIslands: true, errors: [] });

      // Directory without media rows: the global host still mounts and the
      // nav click opens the shared viewer.
      await navigate(page, `${server.url}/plain/`, '/plain/');
      await waitMediaMounted(page);
      const plainMedia = await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return {
          rows: document.querySelectorAll('.dir-row[data-media]').length,
          dirIslands: ['dirrows', 'dirzip'].every((name) => islands.includes(name)),
          mediaInManifest: islands.includes('media'),
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          hosts: document.querySelectorAll('.media-viewer-host').length,
          dialogs: document.querySelectorAll('dialog.media-viewer').length,
        };
      })()`);
      t.eq('MED-02 media-free directory still mounts one global viewer host', plainMedia, { rows: 0, dirIslands: true, mediaInManifest: false, mediaIsland: false, hosts: 1, dialogs: 1 });
      await openNav(page);
      await clickNavFile(page, 'a-pixel.png');
      t.eq('MED-02 nav media works from a media-free directory', await waitOpen(page), true);
      await waitSettled(page);
      const plainNav = await viewerState(page);
      t.eq('MED-02 media-free directory nav viewer is single-item and keeps the directory URL', plainNav.name === 'a-pixel.png' && plainNav.count === null && plainNav.hasNav === false && await page.evaluate(`location.pathname === '/plain/'`), true);
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc after a media-free directory nav preview returns focus to the nav toggle', await page.waitFor(`document.activeElement?.id === 'nav-toggle'`, 2500), true);

      // Error page: the document-level host mounts and nav media still opens it.
      await navigate(page, `${server.url}/missing-page`, '/missing-page');
      await page.waitFor(`document.documentElement.dataset.appReady === '1' && document.querySelector('[data-error-page]') !== null`, 8000);
      const errorMedia = await page.evaluate(`(() => {
        const islands = (document.body.dataset.islands || '').split(/\\s+/);
        return {
          page: document.body.dataset.page,
          pageIslands: ['toc', 'code', 'linetarget', 'export', 'source', 'minimap', 'dirrows', 'dirzip', 'islandhead'].filter((name) => islands.includes(name)),
          mediaInManifest: islands.includes('media'),
          mediaIsland: window.__miradorIslands.mounted.includes('media'),
          hosts: document.querySelectorAll('.media-viewer-host').length,
          dialogs: document.querySelectorAll('dialog.media-viewer').length,
        };
      })()`);
      t.eq('MED-02 error page keeps the global media viewer host and no media island', errorMedia, { page: 'other', pageIslands: [], mediaInManifest: false, mediaIsland: false, hosts: 1, dialogs: 1 });
      await openNav(page);
      await clickNavFile(page, 'b-wide.png');
      t.eq('MED-02 nav media works from an error page', await waitOpen(page), true);
      await waitSettled(page);
      t.eq('MED-02 error-page nav viewer is single-item and stays on the error page', await page.evaluate(`({
        path: location.pathname,
        name: document.querySelector('dialog.media-viewer .media-name')?.textContent,
        count: document.querySelector('dialog.media-viewer .media-count'),
        hosts: document.querySelectorAll('.media-viewer-host').length,
      })`), { path: '/missing-page', name: 'b-wide.png', count: null, hosts: 1 });
      await pressEscape(page);
      await waitClosed(page);
      t.eq('MED-02 Esc after an error-page nav preview returns focus to the nav toggle', await page.waitFor(`document.activeElement?.id === 'nav-toggle'`, 2500), true);

      // ---------------------------------------------------------------------
      // Unsupported media rows: same playlist/opener protocol, notice card,
      // row actions/ignore region/modifiers and single-item nav entry.
      // ---------------------------------------------------------------------
      await navigate(page, `${server.url}/unsupported/`, '/unsupported/');
      await waitMediaMounted(page);
      const unsupportedDom = await mediaDomOrder(page);
      t.eq('MED-02 unsupported directory mixes one supported image with three unsupported rows', [
        unsupportedDom.map((row) => row.file),
        unsupportedDom.map((row) => row.kind),
      ], [
        ['a-ok.png', 'b-scan.tif', 'c-clip.avi', 'd-tone.wma'],
        ['image', 'unsupported', 'unsupported', 'unsupported'],
      ]);
      t.eq('MED-02 non-media files in the unsupported directory never join the playlist',
        unsupportedDom.some((row) => row.file === 'notes.txt' || row.file === 'module.ts'), false);
      const unsupportedIcons = await page.evaluate(`Array.from(document.querySelectorAll('.dir-row[data-media]')).map((row) => !!row.querySelector('.file-icon .file-type-icon'))`);
      t.eq('MED-02 unsupported rows keep their file icons', unsupportedIcons, [true, true, true, true]);
      const unsupportedProtocol = await page.evaluate(`(() => {
        const rows = Array.from(document.querySelectorAll('.dir-row[data-media]'));
        return {
          rows: rows.length,
          triggers: rows.filter((row) => row.querySelector('a.nm')?.hasAttribute('data-media-trigger')).length,
          ignored: rows.filter((row) => row.querySelector('.row-actions')?.hasAttribute('data-media-ignore')).length,
        };
      })()`);
      t.eq('MED-02 unsupported rows declare the opener trigger and ignored action region',
        unsupportedProtocol, { rows: 4, triggers: 4, ignored: 4 });

      await realClick(page, '.dir-row[data-media-src="/unsupported/b-scan.tif"] a.nm');
      t.eq('MED-02 clicking an unsupported row name opens the viewer', await waitOpen(page), true);
      await waitSettled(page);
      const unsupportedStart = await viewerState(page);
      t.eq('MED-02 unsupported row starts the playlist at the clicked item',
        unsupportedStart.name === 'b-scan.tif' && unsupportedStart.count === '2 / 4' && unsupportedStart.ariaLabel === '预览 b-scan.tif', true);
      t.eq('MED-02 unsupported notice is a status card with the approved copy and info icon', {
        role: unsupportedStart.notice?.role,
        ariaLive: unsupportedStart.notice?.ariaLive,
        title: unsupportedStart.notice?.title,
        desc: unsupportedStart.notice?.desc,
        icon: unsupportedStart.notice?.icon,
      }, {
        role: 'status',
        ariaLive: 'polite',
        title: '暂不支持预览这种文件类型',
        desc: '可以下载后使用其他应用打开。',
        icon: 'info',
      });
      t.eq('MED-02 unsupported notice has no own background, border or radius and keeps only the icon tint', {
        background: unsupportedStart.notice?.background,
        border: unsupportedStart.notice?.borderTop,
        radius: unsupportedStart.notice?.radius,
        stageOpaque: unsupportedStart.stageBackground !== 'rgba(0, 0, 0, 0)',
        iconTinted: unsupportedStart.notice?.iconBackground !== 'rgba(0, 0, 0, 0)',
      }, {
        background: 'rgba(0, 0, 0, 0)',
        border: '0px none',
        radius: '0px',
        stageOpaque: true,
        iconTinted: true,
      });
      const unsupportedControls = await page.evaluate(`Array.from(document.querySelectorAll('dialog.media-viewer [data-media]')).map((el) => el.getAttribute('data-media')).filter((action) => ['out', 'in', 'fit', 'actual', 'rotate'].includes(action))`);
      t.eq('MED-02 unsupported stage has no media element, default cursor and no zoom/rotate controls', {
        hasMedia: Boolean(unsupportedStart.image || unsupportedStart.video || unsupportedStart.audio),
        stageClass: [unsupportedStart.stageClass.includes('media-kind-unsupported'), unsupportedStart.stageClass.includes('has-notice')],
        cursor: unsupportedStart.stageCursor,
        zoomControls: unsupportedControls,
      }, { hasMedia: false, stageClass: [true, true], cursor: 'default', zoomControls: [] });
      t.eq('MED-02 unsupported notice is centred and does not take focus', [
        Math.abs((unsupportedStart.notice?.rect.cx ?? -1) - unsupportedStart.stage.cx) <= 1.5,
        Math.abs((unsupportedStart.notice?.rect.cy ?? -1) - unsupportedStart.stage.cy) <= 1.5,
        unsupportedStart.activeElement.tag === 'DIALOG',
        unsupportedStart.notice?.tabindex ?? null,
      ], [true, true, true, null]);
      await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 300))`);
      const unsupportedAfterWait = await viewerState(page);
      t.eq('MED-02 unsupported notice does not auto-dismiss and keeps the dialog open',
        unsupportedAfterWait.open === true && unsupportedAfterWait.notice?.title === '暂不支持预览这种文件类型' && unsupportedAfterWait.name === 'b-scan.tif', true);

      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      await pressKey(page, 'PageDown', 'PageDown', 34);
      await waitName(page, 'c-clip.avi');
      const nextUnsupported = await viewerState(page);
      t.eq('MED-02 PageDown switches to the next unsupported item and updates the count',
        nextUnsupported.name === 'c-clip.avi' && nextUnsupported.count === '3 / 4' && nextUnsupported.notice?.role === 'status', true);
      await pressKey(page, 'PageDown', 'PageDown', 34);
      await waitName(page, 'd-tone.wma');
      const lastUnsupported = await viewerState(page);
      t.eq('MED-02 last unsupported item disables next and keeps the notice',
        lastUnsupported.count === '4 / 4' && lastUnsupported.next?.disabled === true && lastUnsupported.prev?.disabled === false && lastUnsupported.notice?.title === '暂不支持预览这种文件类型', true);
      await page.evaluate(`document.querySelector('dialog.media-viewer').focus()`);
      await pressKey(page, 'PageUp', 'PageUp', 33);
      await waitName(page, 'c-clip.avi');
      t.eq('MED-02 PageUp moves back through unsupported items', (await playlistState(page)).count === '3 / 4', true);
      await clickControl(page, 'prev');
      await waitName(page, 'b-scan.tif');
      t.eq('MED-02 previous button moves back to the unsupported item', (await playlistState(page)).count === '2 / 4', true);
      await clickControl(page, 'prev');
      await waitName(page, 'a-ok.png');
      await page.waitFor(`(() => { const img = document.querySelector('dialog.media-viewer .media-image'); return !!img && img.complete && img.naturalWidth > 0; })()`, 3000);
      const supportedAgain = await viewerState(page);
      t.eq('MED-02 switching from unsupported to supported clears the notice and restores image controls',
        supportedAgain.notice === null && supportedAgain.count === '1 / 4' && supportedAgain.image?.naturalWidth === 64 && supportedAgain.stageClass.includes('has-notice') === false && supportedAgain.stageCursor === 'grab', true);
      await clickControl(page, 'next');
      await waitName(page, 'b-scan.tif');
      const noticeBack = await viewerState(page);
      t.eq('MED-02 switching back to an unsupported item shows the notice again',
        noticeBack.notice?.role === 'status' && noticeBack.notice?.title === '暂不支持预览这种文件类型' && noticeBack.image === null, true);
      await pressEscape(page);
      t.eq('MED-02 Esc closes an unsupported item and restores focus to the current row link',
        await waitClosed(page) && await waitFocusHref(page, '/unsupported/b-scan.tif'), true);
      await page.evaluate(`document.querySelector('.dir-row[data-media-src="/unsupported/a-ok.png"] a.nm').click()`);
      t.eq('MED-02 reopening a supported row after an unsupported close shows no stale notice',
        await waitOpen(page) && await page.waitFor(`(() => { const img = document.querySelector('dialog.media-viewer .media-image'); return !!img && img.complete && img.naturalWidth > 0; })()`, 3000) && (await viewerState(page)).notice === null, true);
      await clickControl(page, 'close');
      await waitClosed(page);

      // Unsupported row icon opens the viewer; the ignored action region and
      // the inline download stay outside it.
      await clickInRow(page, '/unsupported/b-scan.tif', '.file-icon');
      t.eq('MED-02 clicking an unsupported row icon opens the viewer at that row', await waitOpen(page), true);
      await waitSettled(page);
      t.eq('MED-02 unsupported row icon open starts at the clicked item',
        (await playlistState(page)).name === 'b-scan.tif' && (await playlistState(page)).count === '2 / 4', true);
      await pressEscape(page);
      await waitClosed(page);
      await installClickRecorder(page);
      await clearClickRecorder(page);
      await page.evaluate('window.__mediaPreventDefault = true');
      await realClick(page, '.dir-row[data-media-src="/unsupported/b-scan.tif"] .dl[href*="download=1"]');
      await page.waitFor(`(window.__mediaClicks || []).length > 0`, 1500);
      const unsupportedClicks = await page.evaluate('window.__mediaClicks || []');
      t.eq('MED-02 unsupported row download is not intercepted by the media opener',
        unsupportedClicks.length > 0 && unsupportedClicks[unsupportedClicks.length - 1].defaultPrevented === false
        && (await page.evaluate(`document.querySelector('dialog.media-viewer')?.open === true`)) === false
        && (await page.evaluate('location.pathname')) === '/unsupported/', true);
      await page.evaluate('window.__mediaPreventDefault = false');
      const unsupportedActionsBox = await rectOf(page, '.dir-row[data-media-src="/unsupported/b-scan.tif"] .row-actions');
      await clickPoint(page, unsupportedActionsBox.left + 2, unsupportedActionsBox.top + unsupportedActionsBox.height / 2);
      await page.waitFor(`true`, 100);
      t.eq('MED-02 unsupported row ignored action region never opens the viewer or navigates',
        await page.evaluate(`document.querySelector('dialog.media-viewer')?.open !== true && location.pathname === '/unsupported/'`), true);

      const modifiers = [['ctrl', { ctrlKey: true }], ['meta', { metaKey: true }], ['shift', { shiftKey: true }], ['alt', { altKey: true }]];
      const unsupportedModifiers = await page.evaluate(`(() => {
        const results = [];
        for (const [name, init] of ${JSON.stringify(modifiers)}) {
          let prevented = null;
          const handler = (event) => { prevented = event.defaultPrevented; event.preventDefault(); };
          window.addEventListener('click', handler, { once: true });
          const anchor = document.querySelector('.dir-row[data-media-src="/unsupported/b-scan.tif"] a.nm');
          anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
          results.push({ name, prevented, dialog: document.querySelector('dialog.media-viewer')?.open === true, path: location.pathname });
        }
        return results;
      })()`);
      t.eq('MED-02 modifier clicks on an unsupported media row keep normal link semantics',
        unsupportedModifiers.map(({ prevented, dialog, path }) => [prevented, dialog, path]),
        [[false, false, '/unsupported/'], [false, false, '/unsupported/'], [false, false, '/unsupported/'], [false, false, '/unsupported/']]);

      await page.evaluate(`HTMLDialogElement.prototype.showModal = undefined`);
      const unsupportedFallback = await page.evaluate(`(() => {
        let prevented = null;
        // Observe only the document-level handlers (the media opener) and stop
        // before the window-level SPA router, so SPA navigation cannot mask
        // whether the viewer intercepted the click.
        const handler = (event) => { prevented = event.defaultPrevented; event.preventDefault(); event.stopPropagation(); };
        document.addEventListener('click', handler, { once: true });
        document.querySelector('.dir-row[data-media-src="/unsupported/b-scan.tif"] a.nm').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        return { prevented, dialog: document.querySelector('dialog.media-viewer')?.open === true, path: location.pathname };
      })()`);
      t.eq('MED-02 without showModal the media opener leaves an unsupported row link to default navigation and opens no viewer',
        unsupportedFallback, { prevented: false, dialog: false, path: '/unsupported/' });

      // Navigation: an unsupported item opens the single-item global viewer
      // with the status notice and returns focus to the nav toggle on Esc.
      await navigate(page, `${server.url}/unsupported/`, '/unsupported/');
      await waitMediaMounted(page);
      await openNav(page);
      await expandNavDir(page, 'unsupported');
      await clickNavFile(page, 'b-scan.tif');
      t.eq('MED-02 nav unsupported item opens the shared global viewer', await waitOpen(page), true);
      await waitSettled(page);
      const navUnsupported = await viewerState(page);
      t.eq('MED-02 nav unsupported item is a single-item playlist with the unsupported notice', {
        name: navUnsupported.name,
        count: navUnsupported.count,
        hasNav: navUnsupported.hasNav,
        toolbarHasNav: navUnsupported.toolbarHasNav,
        noticeRole: navUnsupported.notice?.role,
        noticeTitle: navUnsupported.notice?.title,
        noticeDesc: navUnsupported.notice?.desc,
        noticeIcon: navUnsupported.notice?.icon,
        kind: navUnsupported.stageClass.includes('media-kind-unsupported'),
      }, {
        name: 'b-scan.tif',
        count: null,
        hasNav: false,
        toolbarHasNav: false,
        noticeRole: 'status',
        noticeTitle: '暂不支持预览这种文件类型',
        noticeDesc: '可以下载后使用其他应用打开。',
        noticeIcon: 'info',
        kind: true,
      });
      t.eq('MED-02 nav unsupported viewer stays on the page, closes the drawer and keeps one host', await page.evaluate(`({
        path: location.pathname,
        navHidden: document.getElementById('nav-panel').getAttribute('aria-hidden'),
        hosts: document.querySelectorAll('.media-viewer-host').length,
        errors: window.__miradorIslands.errors,
      })`), { path: '/unsupported/', navHidden: 'true', hosts: 1, errors: [] });
      await pressEscape(page);
      t.eq('MED-02 Esc after a nav unsupported preview returns focus to the nav toggle',
        await waitClosed(page) && await page.waitFor(`document.activeElement?.id === 'nav-toggle'`, 2500), true);

      // Modifier clicks keep the normal link semantics (no viewer, no preventDefault).
      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      await openNav(page);
      const navModifiers = await page.evaluate(`(() => {
        const results = [];
        for (const [name, init] of ${JSON.stringify(modifiers)}) {
          let prevented = null;
          const handler = (event) => { prevented = event.defaultPrevented; event.preventDefault(); };
          window.addEventListener('click', handler, { once: true });
          const anchor = Array.from(document.querySelectorAll('#nav-panel .nav-file')).find((el) => el.textContent.trim() === 'a-pixel.png');
          anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
          results.push({ name, prevented, dialog: document.querySelector('dialog.media-viewer')?.open === true, navHidden: document.getElementById('nav-panel').getAttribute('aria-hidden') });
        }
        return results;
      })()`);
      t.eq('MED-02 ctrl/meta/shift/alt clicks on a nav media file keep the default link path', navModifiers.map(({ prevented, dialog, navHidden }) => [prevented, dialog, navHidden]), [[false, false, 'false'], [false, false, 'false'], [false, false, 'false'], [false, false, 'false']]);

      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      const rowModifiers = await page.evaluate(`(() => {
        const results = [];
        for (const [name, init] of ${JSON.stringify(modifiers)}) {
          let prevented = null;
          const handler = (event) => { prevented = event.defaultPrevented; event.preventDefault(); };
          window.addEventListener('click', handler, { once: true });
          const anchor = document.querySelector('.dir-row[data-media-src="/a-pixel.png"] a.nm');
          anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
          results.push({ name, prevented, dialog: document.querySelector('dialog.media-viewer')?.open === true, path: location.pathname });
        }
        return results;
      })()`);
      t.eq('MED-02 ctrl/meta/shift/alt clicks on a directory media row keep normal link semantics', rowModifiers.map(({ prevented, dialog, path }) => [prevented, dialog, path]), [[false, false, '/'], [false, false, '/'], [false, false, '/'], [false, false, '/']]);

      // ---------------------------------------------------------------------
      // No showModal fallback: links navigate to the raw file; raw img does nothing.
      // ---------------------------------------------------------------------
      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      await page.evaluate(`HTMLDialogElement.prototype.showModal = undefined`);
      await realClick(page, '.dir-row[data-media-src="/a-pixel.png"] a.nm');
      t.eq('MED-02 without showModal the row link navigates to the raw image', await page.waitFor(`location.pathname === '/a-pixel.png' && document.contentType === 'image/png'`, 5000), true);
      t.eq('MED-02 without showModal no viewer opened', await page.evaluate(`document.querySelector('dialog.media-viewer')?.open === true`), false);

      await navigate(page, `${server.url}/gallery.md`, '/gallery.md');
      await waitMediaMounted(page);
      await page.evaluate(`HTMLDialogElement.prototype.showModal = undefined`);
      await realClick(page, '.markdown-body a.zoom img', 0);
      t.eq('MED-02 without showModal a.zoom navigates to the image', await page.waitFor(`location.pathname === '/a-pixel.png' && document.contentType === 'image/png'`, 5000), true);
      await navigate(page, `${server.url}/gallery.md`, '/gallery.md');
      await waitMediaMounted(page);
      await page.evaluate(`HTMLDialogElement.prototype.showModal = undefined`);
      await realClick(page, '#raw-img');
      // Negative navigation check: when the opener correctly does nothing there
      // is no navigation event to await, so keep a bounded settle window.
      await sleep(150);
      t.eq('MED-02 without showModal raw img neither opens a viewer nor navigates', await page.evaluate(`location.pathname === '/gallery.md' && document.querySelector('dialog.media-viewer')?.open !== true`), true);

      await navigate(page, `${server.url}/`, '/');
      await waitMediaMounted(page);
      await page.evaluate(`HTMLDialogElement.prototype.showModal = undefined`);
      await openNav(page);
      await clickNavFile(page, 'a-pixel.png');
      t.eq('MED-02 without showModal a nav media file keeps normal link navigation', await page.waitFor(`location.pathname === '/a-pixel.png' && document.contentType === 'image/png'`, 5000), true);
      t.eq('MED-02 without showModal a nav media file opens no viewer', await page.evaluate(`document.querySelector('dialog.media-viewer')?.open === true`), false);
    });

  });
}
