/**
 * Folder download: preflight the folder first, confirm when the server would
 * skip links or special files, then ask the server to build the zip and hand
 * the one-time token to the browser so it can save the file without leaving
 * the page. Both the check and the compress phase are cancellable.
 */
import { showLoading, type LoadingHandle } from '../ui/loading';
import { openModal, type ModalHandle } from '../ui/modal';
import { DATA_ATTRS, attrSelector } from '../contracts/dom';

const ZIP_ERROR_FALLBACK = '压缩失败，请稍后重试';
const CHECK_MESSAGE = '正在检查文件夹…';
const COMPRESS_MESSAGE = '正在压缩文件夹…';

interface SkippedEntry {
  path: string;
  reason: string;
}

function readSkipped(value: unknown): SkippedEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: SkippedEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { path?: unknown; reason?: unknown };
    if (typeof entry.path !== 'string' || typeof entry.reason !== 'string') continue;
    entries.push({ path: entry.path, reason: entry.reason });
  }
  return entries;
}

function errorMessage(body: unknown): string {
  if (body && typeof body === 'object') {
    const error = (body as { error?: unknown }).error;
    if (typeof error === 'string' && error.trim()) return error;
  }
  return ZIP_ERROR_FALLBACK;
}

/**
 * Confirmation dialog for skipped entries. Resolves `true` only when the user
 * chooses 继续下载; every cancel path (button, Escape, backdrop) resolves
 * `false` and leaves focus back on the triggering link.
 */
function confirmSkipped(
  link: HTMLAnchorElement,
  skipped: SkippedEntry[],
  onCancel: () => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'zip-confirm-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'zip-confirm';
    dialog.id = 'zip-confirm';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'zip-confirm-title');
    dialog.setAttribute('aria-describedby', 'zip-confirm-desc');
    dialog.setAttribute('tabindex', '-1');

    const head = document.createElement('div');
    head.className = 'zip-confirm-head';
    const icon = document.createElement('span');
    icon.className = 'zip-confirm-icon';
    icon.setAttribute('aria-hidden', 'true');
    const glyph = document.createElement('span');
    glyph.className = 'icon material-symbols-rounded';
    glyph.setAttribute(DATA_ATTRS.icon, 'error');
    icon.appendChild(glyph);
    const heading = document.createElement('div');
    heading.className = 'zip-confirm-heading';
    const title = document.createElement('h2');
    title.className = 'zip-confirm-title';
    title.id = 'zip-confirm-title';
    title.textContent = '部分文件未打包';
    const desc = document.createElement('p');
    desc.className = 'zip-confirm-desc';
    desc.id = 'zip-confirm-desc';
    desc.textContent = `以下 ${skipped.length} 个文件未能加入压缩包，其余内容不受影响。`;
    heading.append(title, desc);
    head.append(icon, heading);

    const list = document.createElement('div');
    list.className = 'zip-confirm-list';
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', '未打包的文件');
    for (const entry of skipped) {
      const item = document.createElement('div');
      item.className = 'zip-confirm-item';
      item.setAttribute('role', 'listitem');
      const path = document.createElement('span');
      path.className = 'zip-confirm-path';
      path.textContent = entry.path;
      const reason = document.createElement('span');
      reason.className = 'zip-confirm-reason';
      reason.textContent = entry.reason;
      item.append(path, reason);
      list.appendChild(item);
    }

    const actions = document.createElement('div');
    actions.className = 'zip-confirm-actions';
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'action';
    cancelButton.textContent = '取消';
    const continueButton = document.createElement('button');
    continueButton.type = 'button';
    continueButton.className = 'action primary';
    continueButton.textContent = '继续下载';
    actions.append(cancelButton, continueButton);

    dialog.append(head, list, actions);
    overlay.appendChild(dialog);
    let modal: ModalHandle | null = null;
    const close = (continueDownload: boolean): void => {
      overlay.remove();
      modal?.close();
      if (!continueDownload) onCancel();
      resolve(continueDownload);
    };
    cancelButton.addEventListener('click', () => close(false));
    continueButton.addEventListener('click', () => close(true));
    document.body.appendChild(overlay);
    modal = openModal({
      id: 'zip-confirm',
      overlay,
      dialog,
      initialFocus: dialog,
      returnFocus: link,
      onDismiss: () => close(false),
    });
  });
}

// `dirzip` is a document-level singleton island: the click delegate is installed
// once for the lifetime of the document and never torn down on SPA navigation,
// which is why the mount deliberately returns void (a singleton cleanup is a
// runtime contract error). In-flight checks/builds run until completion,
// failure, or the user's cancel action.
export function mountDirZip(): void {
  let busy = false;
  let controller: AbortController | null = null;
  let currentRun = 0;
  let overlay: LoadingHandle | null = null;

  function hide(): void {
    overlay?.close();
    overlay = null;
  }

  // Cancelling anything advances the run sequence so late responses or
  // rejections from the cancelled phase can never continue the flow.
  function cancel(): void {
    currentRun += 1;
    controller?.abort();
    controller = null;
    busy = false;
    hide();
  }

  function showFailure(message: string): void {
    overlay?.setMessage(message, 'error');
    overlay?.setCancel('关闭', cancel);
  }

  async function runZip(link: HTMLAnchorElement, checkController: AbortController, run: number): Promise<void> {
    // Each phase gets its own AbortController so aborting compression never
    // marks the already-finished preflight request as aborted. Cancelling
    // advances `currentRun`, which invalidates late responses from any phase.
    const isCurrent = (): boolean => run === currentRun;

    // Phase 1: preflight. It only walks metadata server-side; skipped entries
    // are listed so the user can cancel before anything is compressed.
    const checkUrl = new URL(link.href, location.href);
    checkUrl.searchParams.set('check', '1');
    let skipped: SkippedEntry[];
    try {
      const response = await fetch(checkUrl.toString(), {
        credentials: 'same-origin',
        signal: checkController.signal,
      });
      const body: unknown = await response.json().catch(() => null);
      const payload = body && typeof body === 'object' ? (body as { skipped?: unknown }) : null;
      if (!response.ok || !payload || !Array.isArray(payload.skipped)) {
        if (!isCurrent()) return;
        showFailure(errorMessage(body));
        return;
      }
      skipped = readSkipped(payload.skipped);
    } catch {
      // A cancelled or superseded run already hid its own overlay; a late
      // rejection must never touch a newer run's overlay.
      if (!isCurrent()) return;
      showFailure(ZIP_ERROR_FALLBACK);
      return;
    }
    if (!isCurrent()) return;
    controller = null;

    if (skipped.length > 0) {
      hide();
      const proceed = await confirmSkipped(link, skipped, cancel);
      if (!proceed || !isCurrent()) return;
    }

    // Phase 2: the original prepare -> token -> download flow. With no skipped
    // entries the check card simply switches copy and stays cancellable.
    const compressController = new AbortController();
    controller = compressController;
    if (overlay) {
      overlay.setMessage(COMPRESS_MESSAGE);
    } else {
      overlay = showLoading({
        scene: 'compress',
        message: COMPRESS_MESSAGE,
        cancelLabel: '取消',
        onCancel: cancel,
      });
    }
    const prepareUrl = new URL(link.href, location.href);
    prepareUrl.searchParams.set('prepare', '1');
    let token: string;
    try {
      const response = await fetch(prepareUrl.toString(), {
        credentials: 'same-origin',
        signal: compressController.signal,
      });
      const body: unknown = await response.json().catch(() => null);
      const payload = body && typeof body === 'object' ? (body as { token?: unknown }) : null;
      if (!response.ok || !payload || typeof payload.token !== 'string') {
        if (!isCurrent()) return;
        showFailure(errorMessage(body));
        return;
      }
      token = payload.token;
    } catch {
      if (!isCurrent()) return;
      showFailure(ZIP_ERROR_FALLBACK);
      return;
    }
    if (!isCurrent()) return;
    const target = new URL(link.href, location.href);
    target.searchParams.set('token', token);
    hide();
    const anchor = document.createElement('a');
    anchor.href = target.toString();
    anchor.download = '';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  const onClick = (event: MouseEvent): void => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a' + attrSelector(DATA_ATTRS.zip));
    if (!link) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    const run = ++currentRun;
    const active = new AbortController();
    controller = active;
    overlay = showLoading({
      scene: 'compress',
      message: CHECK_MESSAGE,
      cancelLabel: '取消',
      onCancel: cancel,
    });
    void runZip(link, active, run)
      .catch(() => {
        if (run !== currentRun) return;
        showFailure(ZIP_ERROR_FALLBACK);
      })
      .finally(() => {
        if (run !== currentRun) return;
        controller = null;
        busy = false;
      });
  };

  document.addEventListener('click', onClick);
}
