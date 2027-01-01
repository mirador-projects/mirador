/**
 * Encrypted archive password prompt. The password only travels in the POST
 * body to `/_archive?__mirador=archive`; it is never put in the URL, browser
 * storage or the DOM after submission. Validation and server errors stay
 * inside the open dialog so the reader never loses the prompt context.
 */
import type { IslandCleanup } from '../types';
import { DATA_ATTRS, DOM_SELECTORS } from '../contracts/dom';

type UnlockPayload = {
  status?: string;
  redirect?: string;
  layer?: string;
  title?: string;
  message?: string;
  advice?: string;
};

function isUnlockPayload(value: unknown): value is UnlockPayload {
  return typeof value === 'object' && value !== null;
}

interface UnlockContext {
  dialog: HTMLDialogElement;
  input: HTMLInputElement;
  layer: HTMLElement | null;
  clearError: () => void;
  showError: (message: string) => void;
  setBusy: (value: boolean) => void;
  focusInput: () => void;
  isDisposed: () => boolean;
}

function applyUnlockResult(result: UnlockPayload, ctx: UnlockContext): void {
  if (ctx.isDisposed()) return;
  if (result.status === 'ready') {
    ctx.input.value = '';
    const next =
      typeof result.redirect === 'string' && result.redirect.startsWith('/')
        ? result.redirect
        : `${location.pathname}${location.search}`;
    const shell = window.__miradorShell;
    if (shell) shell.navigate(next, 'extract');
    else window.location.assign(next);
    return;
  }
  ctx.setBusy(false);
  if (result.status === 'need') {
    if (ctx.layer && typeof result.layer === 'string' && result.layer) {
      ctx.layer.textContent = result.layer;
    }
    ctx.input.value = '';
    ctx.clearError();
    ctx.focusInput();
    return;
  }
  const message =
    typeof result.message === 'string' && result.message
      ? result.message
      : '无法验证密码，请稍后重试';
  const advice =
    typeof result.advice === 'string' && result.advice ? ` ${result.advice}` : '';
  ctx.showError(`${message}${advice}`);
}

export function mountArchiveUnlock(): IslandCleanup {
  const dialog = document.getElementById('archive-unlock-dialog') as HTMLDialogElement | null;
  if (!dialog) return () => {};
  const form = dialog.querySelector<HTMLFormElement>(DOM_SELECTORS.archiveUnlockForm);
  const input = dialog.querySelector<HTMLInputElement>(DOM_SELECTORS.archiveUnlockPassword);
  const error = dialog.querySelector<HTMLElement>(DOM_SELECTORS.archiveUnlockError);
  const layer = dialog.querySelector<HTMLElement>(DOM_SELECTORS.archiveUnlockLayer);
  const submit = dialog.querySelector<HTMLButtonElement>(DOM_SELECTORS.archiveUnlockSubmit);
  const cancel = dialog.querySelector<HTMLAnchorElement>(DOM_SELECTORS.archiveUnlockCancel);
  if (!form || !input || !error || !submit) return () => {};

  const endpoint = dialog.getAttribute(DATA_ATTRS.archiveEndpoint) || '/_archive?__mirador=archive';
  const cancelHref = dialog.getAttribute(DATA_ATTRS.archiveCancel) || '/';
  const idleLabel = submit.textContent || '解锁预览';
  let busy = false;
  let disposed = false;
  const controller = new AbortController();

  // The server renders `<dialog open>` so the plain form works without
  // script; upgrade it to a real modal (backdrop + focus handling) with JS.
  if (dialog.open) dialog.close();
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');

  const focusInput = (): void => {
    input.focus();
    input.select();
  };
  const clearError = (): void => {
    error.hidden = true;
    error.textContent = '';
    input.removeAttribute('aria-invalid');
  };
  const showError = (message: string): void => {
    error.textContent = message;
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    focusInput();
  };
  const setBusy = (value: boolean): void => {
    busy = value;
    submit.disabled = value;
    submit.setAttribute('aria-busy', value ? 'true' : 'false');
    submit.textContent = value ? '正在验证…' : idleLabel;
    input.readOnly = value;
  };
  const leave = (): void => {
    input.value = '';
    const shell = window.__miradorShell;
    if (shell) shell.navigate(cancelHref);
    else window.location.assign(cancelHref);
  };

  const onCancel = (event: Event): void => {
    event.preventDefault();
    if (!busy) leave();
  };
  const onBackdropClick = (event: MouseEvent): void => {
    if (event.target === dialog && !busy) leave();
  };
  const onCancelClick = (): void => {
    input.value = '';
  };

  const onSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (busy || disposed) return;
    clearError();
    if (input.value === '') {
      showError('请输入密码');
      return;
    }
    setBusy(true);
    const body = new URLSearchParams();
    body.set('path', dialog.getAttribute(DATA_ATTRS.archivePath) || '');
    body.set('query', dialog.getAttribute(DATA_ATTRS.archiveQuery) || '');
    body.set('password', input.value);
    void fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    })
      .then(async (response) => {
        if (disposed) return;
        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        if (disposed) return;
        const result: UnlockPayload = isUnlockPayload(payload) ? payload : {};
        applyUnlockResult(result, {
          dialog,
          input,
          layer,
          clearError,
          showError,
          setBusy,
          focusInput,
          isDisposed: () => disposed,
        });
      })
      .catch(() => {
        if (disposed) return;
        setBusy(false);
        showError('无法连接服务器，请重试');
      });
  };
  dialog.addEventListener('cancel', onCancel);
  dialog.addEventListener('click', onBackdropClick);
  cancel?.addEventListener('click', onCancelClick);
  form.addEventListener('submit', onSubmit);
  focusInput();

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    disposed = true;
    controller.abort();
    dialog.removeEventListener('cancel', onCancel);
    dialog.removeEventListener('click', onBackdropClick);
    cancel?.removeEventListener('click', onCancelClick);
    form.removeEventListener('submit', onSubmit);
    input.value = '';
    if (dialog.open) dialog.close();
  };
}
