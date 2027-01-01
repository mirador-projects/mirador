/** Confirmation dialog, server errors and page-level error banner for settings. */
import { focusFieldTarget, renderConfirmErrors } from './settings-errors';
import * as confirm from './settings-confirm';
import type { SettingsState } from './settings-state';
import type { SettingsPageConfig } from './settings-config';
import type { FinalChange } from './settings-fields';
import type { SaveErrorPayload } from './settings-types';
import { DATA_ATTRS } from '../contracts/dom';

export class SettingsDialog {
  constructor(
    private readonly state: SettingsState,
    private readonly config: SettingsPageConfig,
    private readonly submit: () => Promise<void>,
  ) {}

  showConfirmError(message: string, field: HTMLElement | null = null): void {
    const { state } = this;
    confirm.showConfirmError(
      {
        confirmError: state.confirmError,
        confirmErrorArea: state.dom.confirmErrorArea,
        confirmGoto: state.confirmGoto,
        setTarget: (target) => {
          state.confirmFieldTarget = target;
        },
      },
      message,
      field,
    );
  }

  showPageError(message: string): void {
    confirm.showPageError(this.state.form, this.state.dom.root, message);
  }

  clearPageError(): void {
    confirm.clearPageError(this.state.dom.root);
  }

  handleServerError(payload: SaveErrorPayload): void {
    const { state } = this;
    const message = (payload.error || '').trim() || '保存设置失败，请检查设置后重试';
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      const items: Array<{ field: string; message: string; label: string }> = [];
      const targets: Array<HTMLElement | null> = [];
      for (const item of payload.errors) {
        const field = typeof item?.field === 'string' ? item.field : '';
        const text = typeof item?.message === 'string' ? item.message.trim() : '';
        if (!text) continue;
        const target = field ? state.applyServerFieldError(field, text) : null;
        items.push({
          field,
          message: text,
          label: target ? state.fieldLabel(target) : field,
        });
        targets.push(target);
      }
      if (items.length > 0) {
        state.confirmFieldTarget = null;
        if (state.confirmDialog?.open) {
          const first = renderConfirmErrors(message, items, targets, {
            onLocate: (target) => {
              this.showConfirmError('');
              if (state.confirmDialog?.open) state.confirmDialog.close();
              state.revealFieldGroup(target);
              focusFieldTarget(target);
            },
          });
          (first ?? state.confirmConfirm)?.focus();
          return;
        }
        this.showPageError(message);
        return;
      }
    }
    const field = state.applyServerFieldError(payload.field || '', message);
    if (state.confirmDialog?.open) {
      this.showConfirmError(message, field);
      state.confirmConfirm?.focus();
      return;
    }
    this.showPageError(message);
  }

  renderConfirmChanges(changes: FinalChange[]): void {
    confirm.renderConfirmChanges(
      { list: this.state.dom.confirmChangesList, desc: this.state.dom.confirmDesc },
      changes,
      this.config.confirmDescription(changes),
    );
  }

  openConfirmDialog(submitter: HTMLButtonElement | null, changes: FinalChange[]): void {
    const { state } = this;
    if (!state.confirmDialog) return;
    state.pendingSubmitter = submitter;
    this.clearPageError();
    this.showConfirmError('');
    if (state.confirmConfirm) {
      state.confirmConfirm.textContent = submitter?.value === 'restart' ? '确认保存并重启' : '确认保存';
    }
    this.renderConfirmChanges(changes);
    if (typeof state.confirmDialog.showModal === 'function') {
      if (!state.confirmDialog.open) state.confirmDialog.showModal();
    } else {
      state.confirmDialog.setAttribute('open', '');
    }
  }

  closeConfirmDialog(): void {
    const { state } = this;
    if (state.saving) return;
    state.pendingSubmitter = null;
    this.showConfirmError('');
    if (state.confirmDialog?.open) state.confirmDialog.close();
  }

  confirmChanges(): void {
    const { state } = this;
    if (!state.form || state.saving) return;
    const validationMessage = state.validateAll();
    if (validationMessage) {
      const invalid = state.firstInvalidField();
      if (state.confirmDialog?.open) {
        this.showConfirmError(validationMessage, invalid);
        state.confirmConfirm?.focus();
      }
      return;
    }
    void this.submit();
  }

  restoreDialogState(): void {
    const { state } = this;
    const dialog = state.confirmDialog;
    if (!dialog) return;
    if (dialog.getAttribute(DATA_ATTRS.openConfirm) === '1') {
      const action = dialog.getAttribute(DATA_ATTRS.confirmAction) === 'restart' ? 'restart' : 'save';
      state.pendingSubmitter =
        state.form?.querySelector<HTMLButtonElement>(`button[type="submit"][value="${action}"]`) ?? null;
      if (state.confirmConfirm) {
        state.confirmConfirm.textContent = action === 'restart' ? '确认保存并重启' : '确认保存';
      }
      const initialField = dialog.getAttribute(DATA_ATTRS.confirmField) || '';
      const initialMessage = state.confirmError && !state.confirmError.hidden
        ? state.confirmError.textContent || ''
        : '';
      if (initialMessage) {
        const field = state.applyServerFieldError(initialField, initialMessage);
        this.showConfirmError(initialMessage, field);
      }
      this.renderConfirmChanges(state.collectFinalChanges());
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }
  }
}
