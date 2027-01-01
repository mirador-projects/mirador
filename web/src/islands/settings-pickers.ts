/** Three-state path picker wiring for the standalone settings page. */
import type { SettingsState } from './settings-state';
import { DATA_ATTRS, DOM_SELECTORS } from '../contracts/dom';

const PICKER_UPLOAD_LABEL = '上传文件';
const PICKER_REPLACE_LABEL = '更换文件';
const PICKER_REPLACE_TITLE = '重新选择文件（会替换当前文件）';
const PICKER_UPLOADED_TITLE = '已保存到配置目录，保存修改后生效';
const PICKER_EMPTY_FILE_ERROR = '这个文件是空的，请重新选择。';

export class SettingsPickers {
  constructor(private readonly state: SettingsState) {}

  /** Wire the three-state path picker: path / selected (pending) / uploaded. */
  bind(): void {
    document
      .querySelectorAll<HTMLInputElement>(DOM_SELECTORS.pathPickerFile)
      .forEach((fileInput) => {
        const picker = fileInput.closest<HTMLElement>(DOM_SELECTORS.pathPicker);
        if (!picker) return;
        fileInput.addEventListener('change', () => {
          this.onPickerFileChange(picker, fileInput);
        });
        picker
          .querySelector<HTMLButtonElement>(DOM_SELECTORS.pathPickerRemove)
          ?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.removePickerValue(picker);
          });
      });
  }

  private pickerParts(picker: HTMLElement) {
    const input = picker.querySelector<HTMLInputElement>(DOM_SELECTORS.pathPickerInput);
    const fileInput = picker.querySelector<HTMLInputElement>(DOM_SELECTORS.pathPickerFile);
    const button = picker.querySelector<HTMLElement>(DOM_SELECTORS.pathPickerButton);
    const actionLabel = button?.querySelector<HTMLElement>(DOM_SELECTORS.pathPickerLabel);
    const chip = picker.querySelector<HTMLElement>(DOM_SELECTORS.pathPickerChip);
    const chipIcon = chip?.querySelector<HTMLElement>(DOM_SELECTORS.icon);
    const chipLabel = chip?.querySelector<HTMLElement>(DOM_SELECTORS.pathPickerChipLabel);
    const remove = picker.querySelector<HTMLButtonElement>(DOM_SELECTORS.pathPickerRemove);
    return { input, fileInput, button, actionLabel, chip, chipIcon, chipLabel, remove };
  }

  applyPickerMode(picker: HTMLElement, mode: 'path' | 'selected' | 'uploaded', fileName = ''): void {
    const { input, button, actionLabel, chip, chipIcon, chipLabel } = this.pickerParts(picker);
    const uploaded = mode === 'uploaded';
    const selected = mode === 'selected';
    const inUpload = uploaded || selected;
    picker.classList.toggle('is-upload', inUpload);
    picker.classList.toggle('is-uploaded', uploaded);
    picker.setAttribute(DATA_ATTRS.state, mode);
    if (input) {
      if (uploaded) input.setAttribute(DATA_ATTRS.uploaded, '1');
      else input.removeAttribute(DATA_ATTRS.uploaded);
    }
    if (chipIcon) chipIcon.setAttribute(DATA_ATTRS.icon, uploaded ? 'check' : 'description');
    if (chipLabel) {
      chipLabel.textContent = uploaded
        ? '已上传'
        : selected
          ? `已选：${fileName}`
          : '';
    }
    if (chip) {
      if (uploaded) chip.title = PICKER_UPLOADED_TITLE;
      else chip.removeAttribute('title');
    }
    if (actionLabel) {
      actionLabel.textContent = inUpload ? PICKER_REPLACE_LABEL : PICKER_UPLOAD_LABEL;
    }
    if (button) {
      button.title = inUpload
        ? PICKER_REPLACE_TITLE
        : picker.getAttribute(DATA_ATTRS.pathTitle) || PICKER_UPLOAD_LABEL;
    }
  }

  private onPickerFileChange(picker: HTMLElement, fileInput: HTMLInputElement): void {
    const { input } = this.pickerParts(picker);
    if (!input) return;
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size === 0) {
      fileInput.value = '';
      // Keep the current state: a path-mode field keeps its path, an uploaded
      // field keeps its managed value; only a pending selection (whose path
      // was already cleared) falls back to an empty path input.
      if (
        picker.classList.contains('is-upload') &&
        !picker.classList.contains('is-uploaded')
      ) {
        input.value = '';
        this.applyPickerMode(picker, 'path');
      }
      this.state.setFieldError(input, PICKER_EMPTY_FILE_ERROR);
      this.state.updateSummaryFlags();
      return;
    }
    // Selecting a file clears the path: only the upload is submitted.
    input.value = '';
    input.removeAttribute('aria-invalid');
    this.state.setFieldError(input, '');
    this.applyPickerMode(picker, 'selected', file.name);
    this.state.updateSummaryFlags();
  }

  private removePickerValue(picker: HTMLElement): void {
    const { input, fileInput } = this.pickerParts(picker);
    if (!input) return;
    if (fileInput) fileInput.value = '';
    input.value = '';
    input.removeAttribute('aria-invalid');
    this.state.setFieldError(input, '');
    this.applyPickerMode(picker, 'path');
    this.state.updateSummaryFlags();
    input.focus();
  }
}
