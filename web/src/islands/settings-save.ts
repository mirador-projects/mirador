/** Save flow, formatter-probe busy row and post-save baseline/upload refresh. */
import { showToast } from '../utils';
import { postSettingsSave, type SettingsProgress } from './settings-transport';
import type { SettingsState } from './settings-state';
import type { SettingsPickers } from './settings-pickers';
import type { SettingsPageConfig } from './settings-config';
import type { SaveErrorPayload, SaveOutcome, SaveSuccessOutcome } from './settings-types';
import { DOM_SELECTORS } from '../contracts/dom';

export class SettingsSaver {
  private busyTimer = 0;

  constructor(
    private readonly state: SettingsState,
    private readonly pickers: SettingsPickers,
    private readonly config: SettingsPageConfig,
    private readonly onServerError: (payload: SaveErrorPayload) => void,
  ) {}

  private hideBusyRow(): void {
    window.clearTimeout(this.busyTimer);
    this.busyTimer = 0;
    const row = document.getElementById('settings-confirm-busy');
    if (row) row.hidden = true;
  }

  /** Show the inline busy row; a numeric progress is a formatter-probe count. */
  private showBusyRow(progress: SettingsProgress | null): void {
    window.clearTimeout(this.busyTimer);
    this.busyTimer = 0;
    const row = document.getElementById('settings-confirm-busy');
    const text = document.getElementById('settings-confirm-busy-text');
    const bar = document.getElementById('settings-confirm-progress');
    const fill = document.getElementById('settings-confirm-progress-fill');
    if (!row) return;
    let label = '正在保存设置…';
    let showBar = false;
    if (progress) {
      if (progress.total > 1) {
        label = `正在校验格式化器…（${progress.done}/${progress.total}）`;
        showBar = true;
      } else {
        label = '正在校验格式化器…';
      }
    }
    if (text) text.textContent = label;
    if (bar) {
      bar.hidden = !showBar;
      if (showBar && progress) {
        bar.setAttribute('aria-valuemax', String(progress.total));
        bar.setAttribute('aria-valuenow', String(progress.done));
        bar.setAttribute('aria-valuetext', label);
      }
    }
    if (fill && progress && progress.total > 0) {
      fill.style.width = `${Math.round((progress.done / progress.total) * 100)}%`;
    } else if (fill) {
      fill.style.width = '0%';
    }
    row.hidden = false;
  }

  async submitSettings(): Promise<void> {
    const { state } = this;
    if (!state.form || state.saving) return;
    const action = state.pendingSubmitter?.value === 'restart' ? 'restart' : 'save';
    const data = new FormData(state.form);
    data.set('action', action);
    state.saving = true;
    state.keepUnlocked = true;
    this.onDialogClearPageError();
    const dialog = state.confirmDialog;
    const button = state.confirmConfirm;
    const cancelButton = state.confirmCancel;
    const gotoButton = state.confirmGoto;
    if (dialog?.open) {
      // Disabling the focused confirm button would otherwise let the
      // scrollable change list inherit focus and show its focus ring while
      // the save runs. Keep focus on the dialog itself instead.
      dialog.tabIndex = -1;
      dialog.focus({ preventScroll: true });
    }
    dialog?.setAttribute('aria-busy', 'true');
    if (button) button.disabled = true;
    if (cancelButton instanceof HTMLButtonElement) cancelButton.disabled = true;
    if (gotoButton) gotoButton.disabled = true;
    this.hideBusyRow();
    // Wait briefly before showing the busy row so a fast local save does not flash it.
    this.busyTimer = window.setTimeout(() => {
      this.busyTimer = 0;
      if (state.saving) this.showBusyRow(null);
    }, 150);
    let outcome: SaveOutcome | null = null;
    try {
      outcome = await postSettingsSave(data, {
        stream: this.config.stream,
        endpoint: this.config.saveEndpoint,
        settingsLinkCommand: () => this.config.settingsLinkCommand(),
        onProgress: (progress) => {
          if (state.saving) this.showBusyRow(progress);
        },
      });
    } finally {
      state.saving = false;
      this.hideBusyRow();
      dialog?.removeAttribute('aria-busy');
      if (button) button.disabled = false;
      if (cancelButton instanceof HTMLButtonElement) cancelButton.disabled = false;
      if (gotoButton) gotoButton.disabled = false;
    }
    if (!outcome) {
      state.keepUnlocked = false;
      return;
    }
    if (outcome.ok) {
      if (action === 'save') {
        this.afterSaveSuccess(outcome);
        return;
      }
      window.location.assign(outcome.redirect);
      return;
    }
    // A rejected save must not keep the page from locking when the user leaves.
    state.keepUnlocked = false;
    this.onServerError(outcome.payload);
  }

  private applyServerRevisions(outcome: SaveSuccessOutcome): void {
    for (const name of ['settings_revision', 'plugins_revision'] as const) {
      const value = outcome[name];
      if (typeof value !== 'string') continue;
      const input = this.state.form?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (input) input.value = value;
    }
  }

  private afterSaveSuccess(outcome: SaveSuccessOutcome): void {
    const { state } = this;
    state.keepUnlocked = false;
    if (state.confirmDialog?.open) state.confirmDialog.close();
    this.applyServerRevisions(outcome);
    this.applyServerUploads(outcome.uploaded);
    state.refreshBaseline();
    state.updateSummaryFlags();
    showToast('保存成功', 1000);
  }

  /**
   * In-place save keeps the page: switch every field uploaded in this save to
   * the 「已上传」 state, store its managed path in the hidden input and clear
   * the file input, then refresh the baseline from this DOM state.
   */
  private applyServerUploads(uploaded: Record<string, string> | undefined): void {
    if (!uploaded) return;
    const { state } = this;
    for (const [name, managedPath] of Object.entries(uploaded)) {
      if (typeof managedPath !== 'string' || !managedPath) continue;
      const input = state.form?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (!input || !state.isPickerInput(input)) continue;
      const picker = input.closest<HTMLElement>(DOM_SELECTORS.pathPicker);
      if (!picker) continue;
      const fileInput = picker.querySelector<HTMLInputElement>(DOM_SELECTORS.pathPickerFile);
      if (fileInput) fileInput.value = '';
      input.value = managedPath;
      input.removeAttribute('aria-invalid');
      state.setFieldError(input, '');
      this.pickers.applyPickerMode(picker, 'uploaded');
    }
  }

  /** Replaced by the controller with the dialog's clearPageError; kept narrow to avoid a module cycle. */
  private onDialogClearPageError: () => void = () => {};
  setClearPageError(clear: () => void): void {
    this.onDialogClearPageError = clear;
  }
}
