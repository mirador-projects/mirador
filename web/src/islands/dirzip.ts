/**
 * Folder download: ask the server to build the zip first, keep the shared
 * loading overlay up while it is compressing, then hand the one-time token to
 * the browser so it can save the file without leaving the page.
 */
import { showLoading, type LoadingHandle } from '../ui/loading';
import { DATA_ATTRS, attrSelector } from '../contracts/dom';

// `dirzip` is a document-level singleton island: the click delegate is installed
// once for the lifetime of the document and never torn down on SPA navigation,
// which is why the mount deliberately returns void (a singleton cleanup is a
// runtime contract error). In-flight builds run until completion, failure, or
// the user's cancel action.
export function mountDirZip(): void {
  let busy = false;
  let controller: AbortController | null = null;
  let currentRun = 0;
  let overlay: LoadingHandle | null = null;

  function hide(): void {
    overlay?.close();
    overlay = null;
  }

  function cancel(): void {
    currentRun += 1;
    controller?.abort();
    controller = null;
    busy = false;
    hide();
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
      message: '正在压缩文件夹…',
      cancelLabel: '取消',
      onCancel: cancel,
    });

    const prepare = new URL(link.href, location.href);
    prepare.searchParams.set('prepare', '1');
    void fetch(prepare.toString(), { credentials: 'same-origin', signal: active.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || typeof body.token !== 'string') {
          throw new Error(
            typeof body.error === 'string' ? body.error : '压缩失败，请稍后重试',
          );
        }
        const target = new URL(link.href, location.href);
        target.searchParams.set('token', body.token);
        hide();
        const anchor = document.createElement('a');
        anchor.href = target.toString();
        anchor.download = '';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      })
      .catch((error: unknown) => {
        if (run !== currentRun) return;
        if (active.signal.aborted) {
          hide();
          return;
        }
        overlay?.setMessage(
          error instanceof Error ? error.message : '压缩失败，请稍后重试',
          'error',
        );
        overlay?.setCancel('关闭', cancel);
      })
      .finally(() => {
        if (run !== currentRun) return;
        controller = null;
        busy = false;
      });
  };

  document.addEventListener('click', onClick);
}
