/**
 * Standalone settings page opened from a one-time CLI link. Navigating away
 * or closing the page invalidates the server-side session. Reloading the page
 * keeps the session, and session expiry/restart replaces the form with a
 * clear locked message instead of silently dropping edits into a 404.
 *
 * This module keeps the session state and save/confirm orchestration. The
 * field reads, size-field math, validation, confirmation rendering and lock
 * transport live in focused sibling modules; DOM lookups are resolved once in
 * the constructor against an injectable root (default `document`).
 */
import { focusFieldTarget, renderConfirmErrors, setInlineFieldError } from "./settings-errors";
import { RootsEditor } from "./settings-roots";
import { resolveSettingsDom, type SettingsDom } from "./settings-dom";
import { lockSettingsSession } from "./settings-session-lock";
import * as confirm from "./settings-confirm";
import * as fields from "./settings-fields";
import * as size from "./settings-size";
import * as validation from "./settings-validation";
import type {
  FieldEdit,
  FieldState,
  FinalChange,
  SettingsFieldElement,
} from "./settings-fields";

export type { FinalChange, SettingsFieldElement } from "./settings-fields";

export type SaveErrorPayload = {
  ok?: boolean;
  error?: string;
  field?: string | null;
  errors?: Array<{ field?: string | null; message?: string }>;
  dialog?: string;
  action?: string;
  redirect?: string;
  settings_revision?: string;
  plugins_revision?: string;
  uploaded?: Record<string, string>;
};

type NavigationLike = {
  addEventListener?: (
    type: string,
    listener: (event: { navigationType?: string }) => void,
  ) => void;
};

export function showSessionEnded(
  message: string,
  root: ParentNode = document,
): void {
  const main = root.querySelector(".settings-standalone-main");
  if (!main) return;
  const card = document.createElement("div");
  card.className = "content-card settings-standalone-card";
  const head = document.createElement("header");
  head.className = "settings-standalone-head";
  const title = document.createElement("h1");
  title.textContent = "设置";
  head.appendChild(title);
  const notice = document.createElement("p");
  notice.className = "settings-ended-message";
  notice.setAttribute("role", "alert");
  notice.textContent = message;
  card.append(head, notice);
  main.replaceChildren(card);
}

export type SaveOutcome =
  | {
      ok: true;
      redirect: string;
      action?: string;
      settings_revision?: string;
      plugins_revision?: string;
      uploaded?: Record<string, string>;
    }
  | { ok: false; payload: SaveErrorPayload };

export type SaveSuccessOutcome = Extract<SaveOutcome, { ok: true }>;

/** Shared state and orchestration for the standalone settings page controller. */
export abstract class SettingsSession {
  abstract submitSettings(): Promise<void>;

  protected readonly dom: SettingsDom;
  protected keepUnlocked = false;
  protected skipLockOnUnload = false;
  protected lock = (): void => {
    lockSettingsSession({
      isSuppressed: () => this.keepUnlocked || this.skipLockOnUnload,
      markLocked: () => {
        this.keepUnlocked = true;
      },
    });
  };
  protected navigation = (window as Window & { navigation?: NavigationLike })
    .navigation;
  protected form: HTMLFormElement | null;
  protected confirmDialog: HTMLDialogElement | null;
  protected confirmDialogForm: HTMLFormElement | null;
  protected baselineInput: HTMLInputElement | null;
  protected baselineValues: Record<string, string> = {};
  protected confirmCancel: HTMLElement | null;
  protected confirmConfirm: HTMLButtonElement | null;
  protected confirmError: HTMLElement | null;
  protected confirmGoto: HTMLButtonElement | null;
  protected pendingSubmitter: HTMLButtonElement | null = null;
  protected saving = false;
  protected confirmFieldTarget: HTMLElement | null = null;
  protected rootsEditor: RootsEditor | null = null;
  protected initialFields = new Map<string, FieldState>();
  protected sessionMs: number;
  private lastInvalidTarget: HTMLElement | null = null;
  private readonly summarySections: HTMLDetailsElement[];

  constructor(root: ParentNode = document) {
    this.dom = resolveSettingsDom(root);
    this.form = this.dom.form;
    this.confirmDialog = this.dom.confirmDialog;
    this.confirmDialogForm = this.dom.confirmDialogForm;
    this.baselineInput = this.dom.baselineInput;
    this.confirmCancel = this.dom.confirmCancel;
    this.confirmConfirm = this.dom.confirmConfirm;
    this.confirmError = this.dom.confirmError;
    this.confirmGoto = this.dom.confirmGoto;
    this.sessionMs = this.dom.sessionMs;
    this.summarySections = this.dom.summarySections;
  }

  editableFields(): SettingsFieldElement[] {
    return fields.editableFields(this.form);
  }

  fieldState(element: SettingsFieldElement): FieldState {
    return fields.fieldState(element);
  }

  isPickerInput(element: Element): element is HTMLInputElement {
    return fields.isPickerInput(element);
  }

  statesEqual(left: FieldState, right: FieldState): boolean {
    return fields.statesEqual(left, right);
  }

  /** TLS pickers are disabled and ignored while 「移除 TLS 配置」 is checked. */
  isTlsPickerIgnored(element: Element): boolean {
    return fields.isTlsPickerIgnored(this.form, element);
  }

  formatSizeDisplay(raw: string): string {
    return size.formatSizeDisplay(raw);
  }

  fieldDisplay(
    element: SettingsFieldElement,
    state: FieldState,
    baseline?: FieldState,
  ): string {
    return fields.fieldDisplay(element, state, baseline);
  }

  fieldLabel(element: HTMLElement): string {
    return fields.fieldLabel(element);
  }

  collectFieldEdits(): FieldEdit[] {
    return fields.collectFieldEdits(this.form, this.initialFields);
  }

  fieldSection(element: SettingsFieldElement): string {
    return fields.fieldSection(element);
  }

  collectFinalChanges(): FinalChange[] {
    return fields.collectFinalChanges(
      this.form,
      this.initialFields,
      this.baselineValues,
      this.rootsEditor,
    );
  }

  updateSummaryFlags(): void {
    fields.updateSummaryFlags({
      form: this.form,
      initialFields: this.initialFields,
      sections: this.summarySections,
      extraEdits: (section) => this.extraSummaryEdits(section),
    });
  }

  protected extraSummaryEdits(section: HTMLElement): number {
    return this.rootsEditor?.isDirtyIn(section) ? 1 : 0;
  }

  sizeFieldElements(name: string) {
    return size.sizeFieldElements(this.form, name);
  }

  combineSizeValue(name: string): string {
    return size.combineSizeValue(this.form, name);
  }

  syncSizeInputs(): void {
    size.syncSizeInputs(this.form);
  }

  setFieldError(element: SettingsFieldElement, message: string): void {
    if (this.rootsEditor?.setRootFieldError(element, message)) return;
    setInlineFieldError(element, message);
  }

  validateSizeField(name: string): string {
    return size.validateSizeField(this.form, name);
  }

  validateFieldElement(element: SettingsFieldElement): string {
    return validation.validateFieldElement(element, {
      form: this.form,
      rootsEditor: this.rootsEditor,
    });
  }

  sizeBaseName(element: Element): string {
    return size.sizeBaseName(element);
  }

  sizeInputFor(element: Element): HTMLInputElement | null {
    return size.sizeInputFor(this.form, element);
  }

  validationElements(): SettingsFieldElement[] {
    return validation.validationElements(this.form, this.rootsEditor);
  }

  revealField(element: HTMLElement): void {
    validation.revealField(element);
  }

  /** Attach the root-list editor when the page renders one (run-unit page). */
  protected mountRootsEditor(): void {
    if (!this.form) return;
    this.rootsEditor = this.form.querySelector("[data-roots-editor]")
      ? new RootsEditor(this.form, () => this.updateSummaryFlags())
      : null;
  }

  validateAll(showErrors = true): string {
    const result = validation.runSettingsValidation({
      form: this.form,
      rootsEditor: this.rootsEditor,
      showErrors,
      setFieldError: (element, message) => this.setFieldError(element, message),
    });
    this.lastInvalidTarget = result.target;
    return result.message;
  }

  syncTlsClearState(): void {
    validation.syncTlsClearState(this.form);
  }

  fieldElementForName(name: string): SettingsFieldElement | null {
    return validation.fieldElementForName(this.form, name);
  }

  revealFieldGroup(field: HTMLElement): void {
    validation.revealFieldGroup(field);
  }

  applyServerFieldError(
    fieldName: string,
    message: string,
  ): HTMLElement | null {
    return validation.applyServerFieldError(fieldName, message, {
      form: this.form,
      rootsEditor: this.rootsEditor,
      setFieldError: (element, text) => this.setFieldError(element, text),
    });
  }

  setGotoButton(
    button: HTMLButtonElement | null,
    target: HTMLElement | null,
    message: string,
  ): void {
    confirm.setGotoButton(button, target, message);
  }

  showConfirmError(
    message: string,
    field: HTMLElement | null = null,
  ): void {
    confirm.showConfirmError(
      {
        confirmError: this.confirmError,
        confirmErrorArea: this.dom.confirmErrorArea,
        confirmGoto: this.confirmGoto,
        setTarget: (target) => {
          this.confirmFieldTarget = target;
        },
      },
      message,
      field,
    );
  }

  showPageError(message: string): void {
    confirm.showPageError(this.form, this.dom.root, message);
  }

  clearPageError(): void {
    confirm.clearPageError(this.dom.root);
  }

  handleServerError(payload: SaveErrorPayload): void {
    const message =
      (payload.error || "").trim() || "保存设置失败，请检查设置后重试";
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      const items: Array<{ field: string; message: string; label: string }> = [];
      const targets: Array<HTMLElement | null> = [];
      for (const item of payload.errors) {
        const field = typeof item?.field === "string" ? item.field : "";
        const text = typeof item?.message === "string" ? item.message.trim() : "";
        if (!text) continue;
        const target = field ? this.applyServerFieldError(field, text) : null;
        items.push({
          field,
          message: text,
          label: target ? this.fieldLabel(target) : field,
        });
        targets.push(target);
      }
      if (items.length > 0) {
        this.confirmFieldTarget = null;
        if (this.confirmDialog?.open) {
          const first = renderConfirmErrors(message, items, targets, {
            onLocate: (target) => {
              this.showConfirmError("");
              if (this.confirmDialog?.open) this.confirmDialog.close();
              this.revealFieldGroup(target);
              focusFieldTarget(target);
            },
          });
          (first ?? this.confirmConfirm)?.focus();
          return;
        }
        this.showPageError(message);
        return;
      }
    }
    const field = this.applyServerFieldError(payload.field || "", message);
    if (this.confirmDialog?.open) {
      this.showConfirmError(message, field);
      this.confirmConfirm?.focus();
      return;
    }
    this.showPageError(message);
  }

  appendDisplayValue(container: HTMLElement, value: string): void {
    confirm.appendDisplayValue(container, value);
  }

  renderConfirmChanges(changes: FinalChange[]): void {
    confirm.renderConfirmChanges(
      { list: this.dom.confirmChangesList, desc: this.dom.confirmDesc },
      changes,
      this.confirmDescription(changes),
    );
  }

  protected confirmDescription(changes: FinalChange[]): string {
    return changes.length > 0
      ? `共 ${changes.length} 项配置将写入运行单元配置，确认后立即保存。`
      : "确认后立即写入运行单元配置。";
  }

  openConfirmDialog(
    submitter: HTMLButtonElement | null,
    changes: FinalChange[],
  ): void {
    if (!this.confirmDialog) return;
    this.pendingSubmitter = submitter;
    this.clearPageError();
    this.showConfirmError("");
    if (this.confirmConfirm) {
      this.confirmConfirm.textContent =
        submitter?.value === "restart" ? "确认保存并重启" : "确认保存";
    }
    this.renderConfirmChanges(changes);
    if (typeof this.confirmDialog.showModal === "function") {
      if (!this.confirmDialog.open) this.confirmDialog.showModal();
    } else {
      this.confirmDialog.setAttribute("open", "");
    }
  }

  closeConfirmDialog(): void {
    if (this.saving) return;
    this.pendingSubmitter = null;
    this.showConfirmError("");
    if (this.confirmDialog?.open) this.confirmDialog.close();
  }

  firstInvalidField(): HTMLElement | null {
    return this.lastInvalidTarget;
  }

  confirmChanges(): void {
    if (!this.form || this.saving) return;
    const validationMessage = this.validateAll();
    if (validationMessage) {
      const invalid = this.firstInvalidField();
      if (this.confirmDialog?.open) {
        this.showConfirmError(validationMessage, invalid);
        this.confirmConfirm?.focus();
      }
      return;
    }
    void this.submitSettings();
  }
}
