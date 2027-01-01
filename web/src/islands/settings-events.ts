/** DOM event wiring for the standalone settings page. */
import { copyWithFeedback } from '../copy-feedback';
import { showToast } from '../utils';
import { focusFieldTarget } from './settings-errors';
import type { SettingsState } from './settings-state';
import type { SettingsDialog } from './settings-dialog';
import type { SettingsPickers } from './settings-pickers';
import type { SettingsSaver } from './settings-save';
import { DATA_ATTRS, DOM_SELECTORS, attrSelector } from '../contracts/dom';

export class SettingsEvents {
  constructor(
    private readonly state: SettingsState,
    private readonly dialog: SettingsDialog,
    private readonly pickers: SettingsPickers,
    private readonly saver: SettingsSaver,
  ) {}

  bind(): void {
    this.bindFormEvents();
    this.bindSubmit();
    this.bindConfirmDialog();
  }

  bindFormEvents(): void {
    const { state } = this;
    state.form
      ?.querySelector<HTMLInputElement>('input[name="tls_clear"]')
      ?.addEventListener('change', () => state.syncTlsClearState());
    state.syncTlsClearState();
    state.updateSummaryFlags();
    state.form?.addEventListener('input', (event) => {
      state.syncSizeInputs();
      state.updateSummaryFlags();
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      )) return;
      if (target.type === 'hidden' || target.type === 'file' || target.type === 'radio') return;
      if (target.getAttribute('aria-invalid') === 'true') {
        const sizeInput = state.sizeInputFor(target);
        const element = sizeInput ?? target;
        const sizeBase = state.sizeBaseName(target);
        state.setFieldError(
          element,
          sizeBase ? state.validateSizeField(sizeBase) : state.validateFieldElement(target),
        );
      }
    });
    state.form?.addEventListener('change', (event) => {
      state.syncSizeInputs();
      state.updateSummaryFlags();
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      )) return;
      if (
        target.type === 'hidden' ||
        target.type === 'file' ||
        target.type === 'checkbox' ||
        target.type === 'radio'
      ) return;
      const sizeInput = state.sizeInputFor(target);
      const element = sizeInput ?? target;
      const sizeBase = state.sizeBaseName(target);
      state.setFieldError(
        element,
        sizeBase ? state.validateSizeField(sizeBase) : state.validateFieldElement(target),
      );
    });
    state.form?.addEventListener('focusout', (event) => {
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      )) return;
      if (
        target.type === 'hidden' ||
        target.type === 'file' ||
        target.type === 'checkbox' ||
        target.type === 'radio'
      ) return;
      const sizeInput = state.sizeInputFor(target);
      const element = sizeInput ?? target;
      const sizeBase = state.sizeBaseName(target);
      state.setFieldError(
        element,
        sizeBase ? state.validateSizeField(sizeBase) : state.validateFieldElement(target),
      );
    });
  }

  bindSubmit(): void {
    const { state, dialog, saver } = this;
    state.form?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!state.form || state.saving) return;
      state.syncSizeInputs();
      if (state.validateAll()) return;
      const submitter = (event as SubmitEvent).submitter;
      const buttonSubmitter = submitter instanceof HTMLButtonElement ? submitter : null;
      if (state.confirmDialog && state.confirmDialogForm) {
        const changes = state.collectFinalChanges();
        if (changes.length > 0) {
          dialog.openConfirmDialog(buttonSubmitter, changes);
          return;
        }
      }
      state.pendingSubmitter = buttonSubmitter;
      void saver.submitSettings();
    });
  }

  bindConfirmDialog(): void {
    const { state, dialog } = this;
    state.confirmDialogForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      dialog.confirmChanges();
    });
    state.confirmCancel?.addEventListener('click', () => dialog.closeConfirmDialog());
    state.confirmConfirm?.addEventListener('click', () => dialog.confirmChanges());
    state.confirmDialog?.addEventListener('cancel', (event) => {
      if (state.saving) {
        event.preventDefault();
        return;
      }
      state.pendingSubmitter = null;
      dialog.showConfirmError('');
    });
    state.confirmGoto?.addEventListener('click', () => {
      const target = state.confirmFieldTarget;
      if (!target) return;
      dialog.showConfirmError('');
      if (state.confirmDialog?.open) state.confirmDialog.close();
      state.revealField(target);
      focusFieldTarget(target);
    });
  }

  bindLifecycleExtras(): void {
    const { state } = this;
    document
      .querySelectorAll<HTMLButtonElement>(attrSelector(DATA_ATTRS.copyConfig))
      .forEach((button) => {
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const target = document.querySelector<HTMLElement>(button.getAttribute(DATA_ATTRS.copyConfig) || '');
          const text = target?.textContent?.trim() || '';
          if (!text) return;
          void copyWithFeedback(button, text, {
            onError: () => showToast('复制失败'),
          });
        });
      });
    this.pickers.bind();
    document
      .querySelectorAll<HTMLInputElement>(DOM_SELECTORS.settingsFormNumericInput)
      .forEach((input) => {
        input.addEventListener('focus', () => {
          window.requestAnimationFrame(() => {
            if (document.activeElement !== input) return;
            if (input.selectionStart === 0) {
              const end = input.value.length;
              input.setSelectionRange(end, end);
            }
          });
        });
      });
  }
}
