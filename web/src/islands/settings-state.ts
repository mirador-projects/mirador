/** DOM state and field/validation facade for the standalone settings page. */
import { resolveSettingsDom, type SettingsDom } from './settings-dom';
import { DATA_ATTRS, attrSelector, queryDom } from '../contracts/dom';
import { RootsEditor } from './settings-roots';
import { lockSettingsSession } from './settings-session-lock';
import { setInlineFieldError } from './settings-errors';
import * as fields from './settings-fields';
import * as size from './settings-size';
import * as validation from './settings-validation';
import type {
  FieldEdit, FieldState, FinalChange, SettingsFieldElement,
} from './settings-fields';
import type { SettingsPageConfig } from './settings-config';

export type { FinalChange, SettingsFieldElement } from './settings-fields';

export class SettingsState {
  readonly dom: SettingsDom;
  readonly form: HTMLFormElement | null;
  readonly confirmDialog: HTMLDialogElement | null;
  readonly confirmDialogForm: HTMLFormElement | null;
  readonly baselineInput: HTMLInputElement | null;
  readonly confirmCancel: HTMLElement | null;
  readonly confirmConfirm: HTMLButtonElement | null;
  readonly confirmError: HTMLElement | null;
  readonly confirmGoto: HTMLButtonElement | null;
  readonly sessionMs: number;
  readonly lockEndpoint: string;
  private readonly summarySections: HTMLDetailsElement[];
  baselineValues: Record<string, string> = {};
  initialFields = new Map<string, FieldState>();
  rootsEditor: RootsEditor | null = null;
  pendingSubmitter: HTMLButtonElement | null = null;
  saving = false;
  confirmFieldTarget: HTMLElement | null = null;
  keepUnlocked = false;
  skipLockOnUnload = false;
  private lastInvalidTarget: HTMLElement | null = null;
  readonly lock = (): void => {
    lockSettingsSession(
      {
        isSuppressed: () => this.keepUnlocked || this.skipLockOnUnload,
        markLocked: () => {
          this.keepUnlocked = true;
        },
      },
      this.lockEndpoint,
    );
  };

  constructor(root: ParentNode, config: SettingsPageConfig) {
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
    this.lockEndpoint = config.lockEndpoint;
  }

  /** Parse the server baseline and snapshot editable fields (mount-time only). */
  initialize(): void {
    try {
      const parsed = JSON.parse(this.baselineInput?.value || '{}') as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.baselineValues = parsed as Record<string, string>;
      }
    } catch {
      this.baselineValues = {};
    }
    for (const element of this.editableFields()) {
      this.initialFields.set(element.name, this.fieldState(element));
    }
  }

  refreshBaseline(): void {
    this.baselineValues = {};
    this.initialFields.clear();
    for (const element of this.editableFields()) {
      this.initialFields.set(element.name, this.fieldState(element));
    }
    if (this.baselineInput) this.baselineInput.value = '{}';
    this.rootsEditor?.refreshBaseline();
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
  isTlsPickerIgnored(element: Element): boolean {
    return fields.isTlsPickerIgnored(this.form, element);
  }
  formatSizeDisplay(raw: string): string {
    return size.formatSizeDisplay(raw);
  }
  fieldDisplay(element: SettingsFieldElement, state: FieldState, baseline?: FieldState): string {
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
    return fields.collectFinalChanges(this.form, this.initialFields, this.baselineValues, this.rootsEditor);
  }
  updateSummaryFlags(): void {
    fields.updateSummaryFlags({
      form: this.form,
      initialFields: this.initialFields,
      sections: this.summarySections,
      extraEdits: (section) => (this.rootsEditor?.isDirtyIn(section) ? 1 : 0),
    });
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
    return validation.validateFieldElement(element, { form: this.form, rootsEditor: this.rootsEditor });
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
  mountRootsEditor(): void {
    if (!this.form) return;
    this.rootsEditor = queryDom(this.form, attrSelector(DATA_ATTRS.rootsEditor))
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
  applyServerFieldError(fieldName: string, message: string): HTMLElement | null {
    return validation.applyServerFieldError(fieldName, message, {
      form: this.form,
      rootsEditor: this.rootsEditor,
      setFieldError: (element, text) => this.setFieldError(element, text),
    });
  }
  firstInvalidField(): HTMLElement | null {
    return this.lastInvalidTarget;
  }
}
