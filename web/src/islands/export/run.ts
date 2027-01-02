import { buildStandaloneHtml } from './standalone';
import { confirmPartialExport, confirmMissingImages, dismissExportConfirm } from './confirm';
import { exportIssuesMessage } from './issue-groups';
import { safeName, flashDone, download, renderPng, clickDownloadLink, type Progress } from './render';
import { createExportMenu } from './menu';
import { dismissLayerContaining } from '../../ui/layers';
import { isAbortError, readExportMaxBytes, readExportMaxPages, readExportMaxDepth } from './base';
import { showToast } from '../../utils';
import { resolvedPalette, resolvedTheme } from '../../theme';
import { showLoading, type LoadingHandle } from '../../ui/loading';
import { INTERNAL_MARKERS, withInternalMarker } from '../../ui/asset-url';
import type { IslandCleanup } from '../../types';
import { DATA_ATTRS, DOM_SELECTORS } from '../../contracts/dom';
import { PROGRESS_MIN_INTERVAL_MS, progressDetail, progressMessage } from './progress';

interface ExportRun {
  update: Progress;
  signal: AbortSignal;
  cancelled: () => boolean;
  start: (label: string) => void;
  end: () => void;
  finish: () => void;
}

interface ExportProgress {
  begin: (label: string) => ExportRun | null;
  dispose: () => void;
}

/** Owns the loading overlay and writes changed progress fields at a bounded rate. */
function createProgressPainter(canUpdate: () => boolean, onCancel: () => void) {
  let handle: LoadingHandle | null = null;
  let lastValue = 0;
  let indeterminate = false;
  let pending: { detail: string; indeterminate: boolean } | null = null;
  let timer = 0;
  let painted = { message: '', detail: '', value: -1, indeterminate: false };

  const resetPainted = (): void => {
    painted = { message: '', detail: '', value: -1, indeterminate: false };
  };

  const clearTimer = (): void => {
    if (!timer) return;
    window.clearTimeout(timer);
    timer = 0;
  };

  /** Write only changed fields; the detail slot is single-line fixed height. */
  const paint = (): void => {
    if (!handle || !pending) return;
    const { detail, indeterminate: nextIndeterminate } = pending;
    pending = null;
    const message = progressMessage(nextIndeterminate, lastValue);
    if (message !== painted.message) {
      handle.setMessage(message);
      painted.message = message;
    }
    if (detail !== painted.detail) {
      handle.setDetail(detail);
      painted.detail = detail;
    }
    if (nextIndeterminate !== painted.indeterminate || (!nextIndeterminate && lastValue !== painted.value)) {
      handle.setProgress(
        nextIndeterminate
          ? { indeterminate: true, label: '导出进度' }
          : { value: lastValue, label: '导出进度' },
      );
      painted.indeterminate = nextIndeterminate;
      painted.value = nextIndeterminate ? -1 : lastValue;
    }
  };

  const schedule = (detail: string, nextIndeterminate: boolean, immediate: boolean): void => {
    pending = { detail, indeterminate: nextIndeterminate };
    if (immediate) {
      clearTimer();
      paint();
      return;
    }
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = 0;
      paint();
    }, PROGRESS_MIN_INTERVAL_MS);
  };

  const update: Progress = (value, nextLabel, options) => {
    if (!canUpdate() || !handle) return;
    const detail = progressDetail(nextLabel);
    if (options?.indeterminate) {
      const modeChanged = !indeterminate;
      indeterminate = true;
      schedule(detail, true, modeChanged);
      return;
    }
    const wasIndeterminate = indeterminate;
    lastValue = Math.max(lastValue, Math.max(0, Math.min(1, value)));
    indeterminate = false;
    // Both mode transitions (determinate -> indeterminate and back) paint
    // immediately; steady-state updates stay coalesced.
    schedule(detail, false, wasIndeterminate);
  };

  const start = (nextLabel: string): void => {
    if (!canUpdate()) return;
    const detail = progressDetail(nextLabel);
    if (!handle) {
      handle = showLoading({
        scene: 'export',
        message: progressMessage(indeterminate, lastValue),
        detail,
        progress: indeterminate
          ? { indeterminate: true, label: '导出进度' }
          : { value: lastValue, label: '导出进度' },
        cancelLabel: '取消',
        onCancel,
      });
      resetPainted();
    }
    // Resuming after a confirm reuses the last progress value instead of
    // restarting at 0%; a fresh run starts from the initial 0.
    schedule(detail, indeterminate, true);
  };

  const clear = (): void => {
    clearTimer();
    pending = null;
    handle?.close();
    handle = null;
    resetPainted();
  };

  const flush = (): void => {
    clearTimer();
    paint();
  };

  return { update, start, flush, clear };
}

function createExportProgress(
  buttons: HTMLButtonElement[],
  onBegin?: () => void,
): ExportProgress {
  let busy = false;
  let disposed = false;
  let current: { id: number; cancel: () => void } | null = null;
  let sequence = 0;

  const restoreButtons = (): void => {
    for (const button of buttons) {
      if (!button.classList.contains('is-done')) button.disabled = false;
    }
  };

  const begin = (label: string): ExportRun | null => {
    if (busy || disposed) return null;
    onBegin?.();
    busy = true;
    const id = ++sequence;
    const abort = new AbortController();
    let active = true;
    let cancelledFlag = false;
    const painter = createProgressPainter(
      () => active && !cancelledFlag && !disposed,
      () => cancelRun(),
    );

    const cancelRun = (): void => {
      if (!active || cancelledFlag) return;
      cancelledFlag = true;
      abort.abort();
      painter.clear();
      if (current?.id === id) {
        current = null;
        busy = false;
        restoreButtons();
      }
    };

    const start = (nextLabel: string): void => {
      if (!active || cancelledFlag) return;
      for (const button of buttons) button.disabled = true;
      painter.start(nextLabel);
    };

    const end = (): void => {
      painter.flush();
      painter.clear();
      restoreButtons();
    };

    const finish = (): void => {
      if (!active) return;
      active = false;
      // A newer run took over after this one was cancelled; never close its
      // overlay or re-enable its buttons from the old task's cleanup.
      if (current?.id !== id) return;
      current = null;
      busy = false;
      painter.flush();
      painter.clear();
      restoreButtons();
    };

    const run: ExportRun = {
      update: painter.update,
      signal: abort.signal,
      cancelled: () => cancelledFlag || disposed,
      start,
      end,
      finish,
    };
    current = { id, cancel: cancelRun };
    start(label);
    return run;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    const running = current;
    current = null;
    busy = false;
    running?.cancel();
    restoreButtons();
  };

  return { begin, dispose };
}

/** Single-file HTML export: build, warn about omissions, then download. */
async function runSingleHtmlExport(
  name: string,
  options: { maxBytes: number; maxPages: number; maxDepth: number },
  htmlButton: HTMLButtonElement | null,
  progress: ExportProgress,
): Promise<void> {
  const article = document.querySelector<HTMLElement>(DOM_SELECTORS.markdownBody);
  if (!article) return;
  const run = progress.begin('打包文件');
  if (!run) return;
  try {
    const result = await buildStandaloneHtml(
      article,
      name,
      options.maxBytes,
      options.maxPages,
      options.maxDepth,
      run.update,
      run.signal,
    );
    if (run.cancelled()) return;
    const warning = exportIssuesMessage(
      result.issues,
      options.maxBytes,
      options.maxPages,
      options.maxDepth,
    );
    if (warning) {
      run.end();
      if (htmlButton) htmlButton.disabled = true;
      const confirmed = await confirmPartialExport(warning, htmlButton);
      if (!confirmed || run.cancelled()) return;
      run.start('写入文件');
    }
    if (run.cancelled()) return;
    run.update(0.94, '写入文件');
    download(new Blob([result.html], { type: 'text/html;charset=utf-8' }), `${safeName(name)}.html`);
    if (htmlButton) flashDone(htmlButton);
  } catch (error) {
    if (!run.cancelled() && !isAbortError(error)) {
      console.error('[mirador] export html failed', error);
      showToast('导出失败，请重试');
    }
  } finally {
    run.finish();
  }
}

/** Offline package export: prepare on the server, then download the zip. */
async function runOfflineExport(
  htmlButton: HTMLButtonElement | null,
  progress: ExportProgress,
): Promise<void> {
  const article = document.querySelector<HTMLElement>(DOM_SELECTORS.markdownBody);
  if (!article) return;
  const run = progress.begin('生成离线包');
  if (!run) return;
  try {
    const baseUrl = htmlButton?.getAttribute(DATA_ATTRS.exportOfflineUrl);
    if (!baseUrl) throw new Error('导出离线包失败，请重试');
    const prepare = new URL(baseUrl, location.href);
    withInternalMarker(prepare, INTERNAL_MARKERS.offline);
    prepare.searchParams.set('prepare', '1');
    prepare.searchParams.set('theme', resolvedTheme());
    prepare.searchParams.set('palette', resolvedPalette());
    run.update(0, '生成离线包', { indeterminate: true });
    const response = await fetch(prepare.toString(), {
      credentials: 'same-origin',
      signal: run.signal,
    });
    const data = await response.json().catch(() => ({})) as {
      token?: unknown;
      name?: unknown;
      size?: unknown;
      error?: unknown;
    };
    if (run.cancelled()) return;
    if (!response.ok || typeof data.token !== 'string') {
      throw new Error(typeof data.error === 'string' ? data.error : '导出离线包失败，请重试');
    }
    const size = typeof data.size === 'number' ? data.size : 0;
    if (size > 1024 * 1024 * 1024) {
      const gb = (size / (1024 * 1024 * 1024)).toFixed(1);
      if (!window.confirm(`离线包约 ${gb} GB，是否继续导出？`)) return;
    }
    if (run.cancelled()) return;
    const target = new URL(baseUrl, location.href);
    withInternalMarker(target, INTERNAL_MARKERS.offline);
    target.searchParams.set('token', data.token);
    const link = document.createElement('a');
    link.href = target.toString();
    link.download = typeof data.name === 'string' ? data.name : '';
    document.body.appendChild(link);
    clickDownloadLink(link);
    link.remove();
    if (htmlButton) flashDone(htmlButton);
  } catch (error) {
    if (!run.cancelled() && !isAbortError(error)) {
      console.error('[mirador] export offline failed', error);
      showToast(error instanceof Error ? error.message : '导出离线包失败，请重试');
    }
  } finally {
    run.finish();
  }
}

/** PNG export through the canvas renderer. */
function bindPngExport(
  pngButton: HTMLButtonElement | null,
  name: string,
  progress: ExportProgress,
): IslandCleanup {
  if (!pngButton) return () => {};
  const onClick = async (): Promise<void> => {
    const article = document.querySelector<HTMLElement>(DOM_SELECTORS.markdownBody);
    if (!article) return;
    const run = progress.begin('准备导出');
    if (!run) return;
    try {
      await renderPng(article, name, run.update, {
        signal: run.signal,
        confirmMissing: async (missing) => {
          run.end();
          const confirmed = await confirmMissingImages(missing, pngButton);
          if (!confirmed || run.cancelled()) return false;
          run.start('准备导出');
          return true;
        },
      });
      if (run.cancelled()) return;
      flashDone(pngButton);
    } catch (error) {
      if (!run.cancelled() && !isAbortError(error)) {
        console.error('[mirador] export png failed', error);
        showToast(error instanceof Error && error.message === '文档过长'
          ? '文档太长，请改用导出 PDF'
          : '导出失败，请重试');
      }
    } finally {
      run.finish();
    }
  };
  pngButton.addEventListener('click', onClick);
  return () => pngButton.removeEventListener('click', onClick);
}

export function mountExport(): IslandCleanup {
  const pngButton = document.getElementById('export-png') as HTMLButtonElement | null;
  const pdfButton = document.getElementById('export-pdf') as HTMLButtonElement | null;
  const htmlButton = document.getElementById('export-html') as HTMLButtonElement | null;
  if (!pngButton && !pdfButton && !htmlButton) return () => {};

  const name = pngButton?.getAttribute(DATA_ATTRS.exportName) || document.title.replace(/ · mirador$/, '');
  const exportMaxBytes = readExportMaxBytes(htmlButton);
  const exportMaxPages = readExportMaxPages(htmlButton);
  const exportMaxDepth = readExportMaxDepth(htmlButton);
  const downloadLink = document.querySelector<HTMLAnchorElement>(
    DOM_SELECTORS.downloadActionLinks,
  );
  const buttons = [pngButton, pdfButton, htmlButton].filter(Boolean) as HTMLButtonElement[];
  const exportMenu = htmlButton ? createExportMenu(htmlButton) : null;
  const progress = createExportProgress(buttons, () => exportMenu?.close());
  const cleanups: IslandCleanup[] = [];

  if (downloadLink) {
    const link = downloadLink;
    const onDownloadClick = (event: MouseEvent): void => {
      if (link.classList.contains('is-done')) {
        event.preventDefault();
        return;
      }
      flashDone(link);
    };
    link.addEventListener('click', onDownloadClick);
    cleanups.push(() => link.removeEventListener('click', onDownloadClick));
  }

  const onPdfClick = (): void => {
    // 交给浏览器打印：打印样式已隐藏顶栏、岛页头、面包屑与 TOC，只留正文。
    window.print();
  };
  pdfButton?.addEventListener('click', onPdfClick);
  cleanups.push(() => pdfButton?.removeEventListener('click', onPdfClick));

  if (htmlButton && exportMenu) {
    const closeMenuForCommand = (): void => {
      exportMenu.close();
      // The export button may sit inside the collapsed "more" panel; choosing a
      // command also closes that parent menu and returns focus to whichever
      // trigger remains visible.
      dismissLayerContaining(htmlButton, 'parent');
      const focusTarget = htmlButton.offsetParent !== null
        ? htmlButton
        : htmlButton.closest(DOM_SELECTORS.islandMore)?.querySelector<HTMLElement>(DOM_SELECTORS.moreButton) ?? null;
      focusTarget?.focus({ preventScroll: true });
    };
    const onHtmlClick = (): void => {
      if (exportMenu.isOpen()) exportMenu.close();
      else exportMenu.open();
    };
    const onSingle = (): void => {
      closeMenuForCommand();
      void runSingleHtmlExport(
        name,
        {
          maxBytes: exportMaxBytes,
          maxPages: exportMaxPages,
          maxDepth: exportMaxDepth,
        },
        htmlButton,
        progress,
      );
    };
    const onOffline = (): void => {
      closeMenuForCommand();
      void runOfflineExport(htmlButton, progress);
    };
    const onWindowResize = (): void => exportMenu.close();
    const onDocumentScroll = (): void => exportMenu.close();
    htmlButton.addEventListener('click', onHtmlClick);
    exportMenu.single.addEventListener('click', onSingle);
    exportMenu.offline.addEventListener('click', onOffline);
    window.addEventListener('resize', onWindowResize);
    document.addEventListener('scroll', onDocumentScroll, true);
    cleanups.push(() => {
      htmlButton.removeEventListener('click', onHtmlClick);
      exportMenu.single.removeEventListener('click', onSingle);
      exportMenu.offline.removeEventListener('click', onOffline);
      window.removeEventListener('resize', onWindowResize);
      document.removeEventListener('scroll', onDocumentScroll, true);
    });
  }

  cleanups.push(bindPngExport(pngButton, name, progress));
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    dismissExportConfirm();
    progress.dispose();
    exportMenu?.destroy();
    for (const cleanup of cleanups) cleanup();
  };
}
