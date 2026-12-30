import {
  SaveSuccessOutcome,
  showSessionEnded,
  SaveOutcome,
} from "./settings-session";
import { copyWithFeedback } from "../copy-feedback";
import { showToast } from "../utils";
import { focusFieldTarget } from "./settings-errors";
import { bindHostControl } from "./settings-host";
import { SettingsSession } from "./settings-session";
import { postSettingsSave, type SettingsProgress } from "./settings-transport";

const PICKER_UPLOAD_LABEL = "上传文件";
const PICKER_REPLACE_LABEL = "更换文件";
const PICKER_REPLACE_TITLE = "重新选择文件（会替换当前文件）";
const PICKER_UPLOADED_TITLE = "已保存到配置目录，保存修改后生效";
const PICKER_EMPTY_FILE_ERROR = "这个文件是空的，请重新选择。";

/** The command that recreates the settings link for this instance. */
function settingsLinkCommand(): string {
  const unit = document
    .getElementById("settings-unit-name")
    ?.textContent?.trim();
  if (unit) return `mirador settings-link ${unit}`;
  return document.getElementById("global-settings-form")
    ? "mirador settings-link --global"
    : "mirador settings-link <运行单元名>";
}

/** Wiring, submit and dialog flows for the standalone settings page. */
export class SettingsController extends SettingsSession {
  private busyTimer = 0;

  private hideBusyRow(): void {
    window.clearTimeout(this.busyTimer);
    this.busyTimer = 0;
    const row = document.getElementById("settings-confirm-busy");
    if (row) row.hidden = true;
  }

  /** Show the inline busy row; a numeric progress is a formatter-probe count. */
  private showBusyRow(progress: SettingsProgress | null): void {
    window.clearTimeout(this.busyTimer);
    this.busyTimer = 0;
    const row = document.getElementById("settings-confirm-busy");
    const text = document.getElementById("settings-confirm-busy-text");
    const bar = document.getElementById("settings-confirm-progress");
    const fill = document.getElementById("settings-confirm-progress-fill");
    if (!row) return;
    let label = "正在保存设置…";
    let showBar = false;
    if (progress) {
      if (progress.total > 1) {
        label = `正在校验格式化器…（${progress.done}/${progress.total}）`;
        showBar = true;
      } else {
        label = "正在校验格式化器…";
      }
    }
    if (text) text.textContent = label;
    if (bar) {
      bar.hidden = !showBar;
      if (showBar && progress) {
        bar.setAttribute("aria-valuemax", String(progress.total));
        bar.setAttribute("aria-valuenow", String(progress.done));
        bar.setAttribute("aria-valuetext", label);
      }
    }
    if (fill && progress && progress.total > 0) {
      fill.style.width = `${Math.round((progress.done / progress.total) * 100)}%`;
    } else if (fill) {
      fill.style.width = "0%";
    }
    row.hidden = false;
  }

  async submitSettings(): Promise<void> {
    if (!this.form || this.saving) return;
    const action =
      this.pendingSubmitter?.value === "restart" ? "restart" : "save";
    const data = new FormData(this.form);
    data.set("action", action);
    this.saving = true;
    this.keepUnlocked = true;
    this.clearPageError();
    const dialog = this.confirmDialog;
    const button = this.confirmConfirm;
    const cancelButton = this.confirmCancel;
    const gotoButton = this.confirmGoto;
    if (dialog?.open) {
      // Disabling the focused confirm button would otherwise let the
      // scrollable change list inherit focus and show its focus ring while
      // the save runs. Keep focus on the dialog itself instead.
      dialog.tabIndex = -1;
      dialog.focus({ preventScroll: true });
    }
    dialog?.setAttribute("aria-busy", "true");
    if (button) button.disabled = true;
    if (cancelButton instanceof HTMLButtonElement) cancelButton.disabled = true;
    if (gotoButton) gotoButton.disabled = true;
    this.hideBusyRow();
    // Wait briefly before showing the busy row so a fast local save does not flash it.
    this.busyTimer = window.setTimeout(() => {
      this.busyTimer = 0;
      if (this.saving) this.showBusyRow(null);
    }, 150);
    const stream = this.form.id === "global-settings-form";
    let outcome: SaveOutcome | null = null;
    try {
      outcome = await postSettingsSave(data, {
        stream,
        settingsLinkCommand: () => settingsLinkCommand(),
        onProgress: (progress) => {
          if (this.saving) this.showBusyRow(progress);
        },
      });
    } finally {
      this.saving = false;
      this.hideBusyRow();
      dialog?.removeAttribute("aria-busy");
      if (button) button.disabled = false;
      if (cancelButton instanceof HTMLButtonElement)
        cancelButton.disabled = false;
      if (gotoButton) gotoButton.disabled = false;
    }
    if (!outcome) {
      this.keepUnlocked = false;
      return;
    }
    if (outcome.ok) {
      if (action === "save") {
        this.afterSaveSuccess(outcome);
        return;
      }
      window.location.assign(outcome.redirect);
      return;
    }
    // A rejected save must not keep the page from locking when the user leaves.
    this.keepUnlocked = false;
    this.handleServerError(outcome.payload);
  }

  protected refreshBaseline(): void {
    this.baselineValues = {};
    this.initialFields.clear();
    for (const element of this.editableFields()) {
      this.initialFields.set(element.name, this.fieldState(element));
    }
    if (this.baselineInput) this.baselineInput.value = "{}";
    this.rootsEditor?.refreshBaseline();
  }

  private applyServerRevisions(outcome: SaveSuccessOutcome): void {
    for (const name of [
      "settings_revision",
      "plugins_revision",
    ] as const) {
      const value = outcome[name];
      if (typeof value !== "string") continue;
      const input = this.form?.querySelector<HTMLInputElement>(
        `input[name="${name}"]`,
      );
      if (input) input.value = value;
    }
  }

  protected afterSaveSuccess(outcome: SaveSuccessOutcome): void {
    this.keepUnlocked = false;
    if (this.confirmDialog?.open) this.confirmDialog.close();
    this.applyServerRevisions(outcome);
    this.applyServerUploads(outcome.uploaded);
    this.refreshBaseline();
    this.updateSummaryFlags();
    showToast("保存成功", 1000);
  }

  /**
   * In-place save keeps the page: switch every field uploaded in this save to
   * the 「已上传」 state, store its managed path in the hidden input and clear
   * the file input, then refresh the baseline from this DOM state.
   */
  private applyServerUploads(uploaded: Record<string, string> | undefined): void {
    if (!uploaded) return;
    for (const [name, managedPath] of Object.entries(uploaded)) {
      if (typeof managedPath !== "string" || !managedPath) continue;
      const input = this.form?.querySelector<HTMLInputElement>(
        `input[name="${name}"]`,
      );
      if (!input || !this.isPickerInput(input)) continue;
      const picker = input.closest<HTMLElement>(".path-picker");
      if (!picker) continue;
      const fileInput = picker.querySelector<HTMLInputElement>(
        ".path-picker-file",
      );
      if (fileInput) fileInput.value = "";
      input.value = managedPath;
      input.removeAttribute("aria-invalid");
      this.setFieldError(input, "");
      this.applyPickerMode(picker, "uploaded");
    }
  }

  mount(): void {
    this.navigation?.addEventListener?.("navigate", (event) => {
      if (event.navigationType === "reload") this.skipLockOnUnload = true;
    });
    try {
      const parsed = JSON.parse(this.baselineInput?.value || "{}") as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        this.baselineValues = parsed as Record<string, string>;
      }
    } catch {
      this.baselineValues = {};
    }
    for (const element of this.editableFields()) {
      this.initialFields.set(element.name, this.fieldState(element));
    }
    bindHostControl(this.form);
    this.mountRootsEditor();
    this.bindFormEvents();
    this.bindSubmit();
    this.bindConfirmDialog();
    this.restoreDialogState();
    this.bindLifecycle();
  }

  bindFormEvents(): void {
    this.form
      ?.querySelector<HTMLInputElement>('input[name="tls_clear"]')
      ?.addEventListener("change", () => this.syncTlsClearState());
    this.syncTlsClearState();
    this.updateSummaryFlags();
    this.form?.addEventListener("input", (event) => {
      this.syncSizeInputs();
      this.updateSummaryFlags();
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ))
        return;
      if (target.type === "hidden" || target.type === "file" || target.type === "radio") return;
      if (target.getAttribute("aria-invalid") === "true") {
        const sizeInput = this.sizeInputFor(target);
        const element = sizeInput ?? target;
        const sizeBase = this.sizeBaseName(target);
        this.setFieldError(
          element,
          sizeBase
            ? this.validateSizeField(sizeBase)
            : this.validateFieldElement(target),
        );
      }
    });
    this.form?.addEventListener("change", (event) => {
      this.syncSizeInputs();
      this.updateSummaryFlags();
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ))
        return;
      if (
        target.type === "hidden" ||
        target.type === "file" ||
        target.type === "checkbox" ||
        target.type === "radio"
      )
        return;
      const sizeInput = this.sizeInputFor(target);
      const element = sizeInput ?? target;
      const sizeBase = this.sizeBaseName(target);
      this.setFieldError(
        element,
        sizeBase
          ? this.validateSizeField(sizeBase)
          : this.validateFieldElement(target),
      );
    });
    this.form?.addEventListener("focusout", (event) => {
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ))
        return;
      if (
        target.type === "hidden" ||
        target.type === "file" ||
        target.type === "checkbox" ||
        target.type === "radio"
      )
        return;
      const sizeInput = this.sizeInputFor(target);
      const element = sizeInput ?? target;
      const sizeBase = this.sizeBaseName(target);
      this.setFieldError(
        element,
        sizeBase
          ? this.validateSizeField(sizeBase)
          : this.validateFieldElement(target),
      );
    });
  }

  bindSubmit(): void {
    this.form?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.form || this.saving) return;
      this.syncSizeInputs();
      if (this.validateAll()) return;
      const submitter = (event as SubmitEvent).submitter;
      const buttonSubmitter =
        submitter instanceof HTMLButtonElement ? submitter : null;
      if (this.confirmDialog && this.confirmDialogForm) {
        const changes = this.collectFinalChanges();
        if (changes.length > 0) {
          this.openConfirmDialog(buttonSubmitter, changes);
          return;
        }
      }
      this.pendingSubmitter = buttonSubmitter;
      void this.submitSettings();
    });
  }

  bindConfirmDialog(): void {
    this.confirmDialogForm?.addEventListener("submit", (event) => {
      event.preventDefault();
      this.confirmChanges();
    });
    this.confirmCancel?.addEventListener("click", () =>
      this.closeConfirmDialog(),
    );
    this.confirmConfirm?.addEventListener("click", () => this.confirmChanges());
    this.confirmDialog?.addEventListener("cancel", (event) => {
      if (this.saving) {
        event.preventDefault();
        return;
      }
      this.pendingSubmitter = null;
      this.showConfirmError("");
    });
    this.confirmGoto?.addEventListener("click", () => {
      const target = this.confirmFieldTarget;
      if (!target) return;
      this.showConfirmError("");
      if (this.confirmDialog?.open) this.confirmDialog.close();
      this.revealField(target);
      focusFieldTarget(target);
    });
  }

  restoreDialogState(): void {
    if (this.confirmDialog?.dataset.openConfirm === "1") {
      const action =
        this.confirmDialog.dataset.confirmAction === "restart"
          ? "restart"
          : "save";
      this.pendingSubmitter =
        this.form?.querySelector<HTMLButtonElement>(
          `button[type="submit"][value="${action}"]`,
        ) ?? null;
      if (this.confirmConfirm)
        this.confirmConfirm.textContent =
          action === "restart" ? "确认保存并重启" : "确认保存";
      const initialField = this.confirmDialog.dataset.confirmField || "";
      const initialMessage =
        this.confirmError && !this.confirmError.hidden
          ? this.confirmError.textContent || ""
          : "";
      if (initialMessage) {
        const field = this.applyServerFieldError(initialField, initialMessage);
        this.showConfirmError(initialMessage, field);
      }
      this.renderConfirmChanges(this.collectFinalChanges());
      if (typeof this.confirmDialog.showModal === "function") {
        if (!this.confirmDialog.open) this.confirmDialog.showModal();
      } else {
        this.confirmDialog.setAttribute("open", "");
      }
    }
  }

  bindLifecycle(): void {
    window.addEventListener("pagehide", () => this.lock());
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) window.location.reload();
    });
    if (Number.isFinite(this.sessionMs) && this.sessionMs > 0) {
      window.setTimeout(() => {
        this.keepUnlocked = true;
        showSessionEnded(
          `设置链接已失效，请重新运行 ${settingsLinkCommand()} 生成新链接。`,
        );
      }, this.sessionMs);
    }
    document
      .querySelectorAll<HTMLButtonElement>("[data-copy-config]")
      .forEach((button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          const target = document.querySelector<HTMLElement>(
            button.dataset.copyConfig || "",
          );
          const text = target?.textContent?.trim() || "";
          if (!text) return;
          void copyWithFeedback(button, text, {
            onError: () => showToast("复制失败"),
          });
        });
      });
    this.bindPathPickers();
    document
      .querySelectorAll<HTMLInputElement>(
        'form.settings-form input[inputmode="numeric"]',
      )
      .forEach((input) => {
        input.addEventListener("focus", () => {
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

  /** Wire the three-state path picker: path / selected (pending) / uploaded. */
  private bindPathPickers(): void {
    document
      .querySelectorAll<HTMLInputElement>(".path-picker-file")
      .forEach((fileInput) => {
        const picker = fileInput.closest<HTMLElement>(".path-picker");
        if (!picker) return;
        fileInput.addEventListener("change", () => {
          this.onPickerFileChange(picker, fileInput);
        });
        picker
          .querySelector<HTMLButtonElement>(".path-picker-remove")
          ?.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.removePickerValue(picker);
          });
      });
  }

  private pickerParts(picker: HTMLElement) {
    const input = picker.querySelector<HTMLInputElement>(
      ".path-picker-input",
    );
    const fileInput = picker.querySelector<HTMLInputElement>(
      ".path-picker-file",
    );
    const button = picker.querySelector<HTMLElement>(".path-picker-button");
    const actionLabel = button?.querySelector<HTMLElement>(
      ".path-picker-label",
    );
    const chip = picker.querySelector<HTMLElement>(".path-picker-chip");
    const chipIcon = chip?.querySelector<HTMLElement>(".icon");
    const chipLabel = chip?.querySelector<HTMLElement>(
      ".path-picker-chip-label",
    );
    const remove = picker.querySelector<HTMLButtonElement>(
      ".path-picker-remove",
    );
    return { input, fileInput, button, actionLabel, chip, chipIcon, chipLabel, remove };
  }

  private applyPickerMode(
    picker: HTMLElement,
    mode: "path" | "selected" | "uploaded",
    fileName = "",
  ): void {
    const { input, button, actionLabel, chip, chipIcon, chipLabel } =
      this.pickerParts(picker);
    const uploaded = mode === "uploaded";
    const selected = mode === "selected";
    const inUpload = uploaded || selected;
    picker.classList.toggle("is-upload", inUpload);
    picker.classList.toggle("is-uploaded", uploaded);
    picker.dataset.state = mode;
    if (input) {
      if (uploaded) input.dataset.uploaded = "1";
      else delete input.dataset.uploaded;
    }
    if (chipIcon) chipIcon.dataset.icon = uploaded ? "check" : "description";
    if (chipLabel) {
      chipLabel.textContent = uploaded
        ? "已上传"
        : selected
          ? `已选：${fileName}`
          : "";
    }
    if (chip) {
      if (uploaded) chip.title = PICKER_UPLOADED_TITLE;
      else chip.removeAttribute("title");
    }
    if (actionLabel) {
      actionLabel.textContent = inUpload
        ? PICKER_REPLACE_LABEL
        : PICKER_UPLOAD_LABEL;
    }
    if (button) {
      button.title = inUpload
        ? PICKER_REPLACE_TITLE
        : picker.dataset.pathTitle || PICKER_UPLOAD_LABEL;
    }
  }

  private onPickerFileChange(
    picker: HTMLElement,
    fileInput: HTMLInputElement,
  ): void {
    const { input } = this.pickerParts(picker);
    if (!input) return;
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size === 0) {
      fileInput.value = "";
      // Keep the current state: a path-mode field keeps its path, an uploaded
      // field keeps its managed value; only a pending selection (whose path
      // was already cleared) falls back to an empty path input.
      if (
        picker.classList.contains("is-upload") &&
        !picker.classList.contains("is-uploaded")
      ) {
        input.value = "";
        this.applyPickerMode(picker, "path");
      }
      this.setFieldError(input, PICKER_EMPTY_FILE_ERROR);
      this.updateSummaryFlags();
      return;
    }
    // Selecting a file clears the path: only the upload is submitted.
    input.value = "";
    input.removeAttribute("aria-invalid");
    this.setFieldError(input, "");
    this.applyPickerMode(picker, "selected", file.name);
    this.updateSummaryFlags();
  }

  private removePickerValue(picker: HTMLElement): void {
    const { input, fileInput } = this.pickerParts(picker);
    if (!input) return;
    if (fileInput) fileInput.value = "";
    input.value = "";
    input.removeAttribute("aria-invalid");
    this.setFieldError(input, "");
    this.applyPickerMode(picker, "path");
    this.updateSummaryFlags();
    input.focus();
  }
}
