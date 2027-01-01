/** Partial-export and missing-image confirmation dialogs (rendering only). */
import { createCopyGlyph, copyWithFeedback } from '../../copy-feedback';
import { showToast } from '../../utils';
import { bindHelpTip, createInfoGlyph, type HelpTipHandle } from '../../help-tip';
import { placeAnchoredHelpTip } from '../../ui/help-surface';
import { openModal, type ModalHandle } from '../../ui/modal';
import type { ExportIssueGroup, ExportIssueReport } from './issue-groups';
import { DATA_ATTRS } from '../../contracts/dom';

function feedbackCopyButton(report: ExportIssueReport): HTMLButtonElement {
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'action export-confirm-copy';
  copy.id = 'export-confirm-copy';
  copy.setAttribute('aria-label', '复制反馈信息');
  const copyLabel = document.createElement('span');
  copyLabel.className = 'copy-label';
  copyLabel.textContent = '复制反馈信息';
  copy.append(createCopyGlyph(), copyLabel);
  copy.addEventListener('click', () => {
    void copyWithFeedback(copy, report.feedback, {
      onError: () => showToast('复制失败，请重试'),
    });
  });
  return copy;
}

const activeExportConfirm = new Set<() => void>();

/** Dismiss every open partial-export confirmation (used when the page unmounts). */
export function dismissExportConfirm(): void {
  for (const dismiss of Array.from(activeExportConfirm)) dismiss();
}

interface ConfirmDialogShell {
  overlay: HTMLElement;
  dialog: HTMLElement;
  heading: HTMLElement;
  actions: HTMLElement;
  details: HTMLElement | null;
  cancel: HTMLButtonElement;
  confirm: HTMLButtonElement;
}

function buildDialogShell(options: {
  title: string;
  subtitle: string;
  message: string;
  hasGroups: boolean;
}): ConfirmDialogShell {
  const overlay = document.createElement('div');
  overlay.className = 'export-confirm-overlay';
  const dialog = document.createElement('div');
  dialog.className = options.hasGroups ? 'export-confirm has-details' : 'export-confirm';
  dialog.id = 'export-confirm';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'export-confirm-title');
  dialog.setAttribute('aria-describedby', 'export-confirm-subtitle export-confirm-message');
  const head = document.createElement('div');
  head.className = 'export-confirm-head';
  const icon = document.createElement('span');
  icon.className = 'export-confirm-icon';
  icon.setAttribute('aria-hidden', 'true');
  const iconGlyph = document.createElement('span');
  iconGlyph.className = 'icon material-symbols-rounded';
  iconGlyph.setAttribute(DATA_ATTRS.icon, 'error');
  icon.appendChild(iconGlyph);
  const heading = document.createElement('div');
  heading.className = 'export-confirm-heading';
  const title = document.createElement('h2');
  title.className = 'export-confirm-title';
  title.id = 'export-confirm-title';
  title.textContent = options.title;
  const subtitle = document.createElement('p');
  subtitle.className = 'export-confirm-desc';
  subtitle.id = 'export-confirm-subtitle';
  subtitle.textContent = options.subtitle;
  heading.append(title, subtitle);
  head.append(icon, heading);
  const text = document.createElement('p');
  text.className = 'export-confirm-message';
  text.id = 'export-confirm-message';
  text.textContent = options.message;
  const details = options.hasGroups ? document.createElement('div') : null;
  if (details) {
    details.className = 'export-confirm-groups';
    details.id = 'export-confirm-groups';
  }
  const actions = document.createElement('div');
  actions.className = 'export-confirm-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'action';
  cancel.id = 'export-confirm-cancel';
  cancel.textContent = '取消';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'action primary';
  confirm.id = 'export-confirm-continue';
  confirm.textContent = '跳过并导出';
  dialog.append(head, text);
  if (details) dialog.appendChild(details);
  dialog.appendChild(actions);
  overlay.appendChild(dialog);
  return { overlay, dialog, heading, actions, details, cancel, confirm };
}

function helpInfo(host: HTMLElement, id: string, label: string, text: string): HelpTipHandle {
  host.className = 'settings-help export-confirm-info';
  host.id = id;
  host.tabIndex = 0;
  host.setAttribute('role', 'note');
  host.setAttribute('aria-label', `${label}：查看原因与建议`);
  host.appendChild(createInfoGlyph());
  return bindHelpTip(host, text, {
    onOpen: (anchor, tip) => placeAnchoredHelpTip(anchor, tip),
  });
}

function appendGroup(
  details: HTMLElement,
  group: ExportIssueGroup,
  index: number,
  handles: HelpTipHandle[],
): void {
  const section = document.createElement('section');
  section.className = 'export-confirm-group';
  const head = document.createElement('div');
  head.className = 'export-confirm-group-head';
  const heading = document.createElement('h3');
  heading.className = 'export-confirm-group-title';
  heading.textContent = group.count > 0 ? `${group.label}（${group.count}）` : group.label;
  const info = document.createElement('span');
  const helpText = [
    `原因：${group.reason}`,
    `建议：${group.advice}`,
    ...(group.code ? [`诊断信息：${group.code}`] : []),
  ].join('\n');
  handles.push(helpInfo(info, `export-confirm-info-${index}`, group.label, helpText));
  head.append(heading, info);
  const list = document.createElement('ul');
  list.className = 'export-confirm-paths';
  for (const path of group.paths) {
    const item = document.createElement('li');
    item.textContent = path;
    list.appendChild(item);
  }
  section.append(head, list);
  if (group.hint) {
    const hint = document.createElement('p');
    hint.className = 'export-confirm-hint';
    hint.textContent = group.hint;
    section.appendChild(hint);
  }
  details.appendChild(section);
}

export function confirmPartialExport(
  report: ExportIssueReport,
  returnFocus: HTMLElement | null,
): Promise<boolean> {
  return new Promise((resolve) => {
    const shell = buildDialogShell({
      title: '部分内容未内嵌',
      subtitle: report.subtitle,
      message: report.message,
      hasGroups: report.groups.length > 0,
    });
    const infoHandles: HelpTipHandle[] = [];
    if (shell.details) {
      report.groups.forEach((group, index) => appendGroup(shell.details!, group, index, infoHandles));
      shell.actions.appendChild(feedbackCopyButton(report));
    }
    shell.actions.append(shell.cancel, shell.confirm);
    const closeOpenInfo = (): void => {
      for (const handle of infoHandles) handle.close();
    };
    window.addEventListener('scroll', closeOpenInfo, true);
    window.addEventListener('resize', closeOpenInfo);
    let modal: ModalHandle | null = null;
    const close = (result: boolean): void => {
      activeExportConfirm.delete(dismiss);
      window.removeEventListener('scroll', closeOpenInfo, true);
      window.removeEventListener('resize', closeOpenInfo);
      for (const handle of infoHandles) handle.dispose();
      shell.overlay.remove();
      modal?.close();
      resolve(result);
    };
    const dismiss = (): void => close(false);
    activeExportConfirm.add(dismiss);
    shell.cancel.addEventListener('click', () => close(false));
    shell.confirm.addEventListener('click', () => close(true));
    document.body.appendChild(shell.overlay);
    modal = openModal({
      id: 'export-confirm',
      overlay: shell.overlay,
      dialog: shell.dialog,
      initialFocus: shell.dialog,
      returnFocus,
      onDismiss: () => close(false),
    });
  });
}

/** Confirm continuing a PNG export when some images failed to load. */
export function confirmMissingImages(
  images: string[],
  returnFocus: HTMLElement | null,
): Promise<boolean> {
  return new Promise((resolve) => {
    const shell = buildDialogShell({
      title: '部分图片未能加载',
      subtitle: `有 ${images.length} 张图片未能加载，导出后将不会显示。`,
      message: '继续导出会缺少这些图片，仍要导出吗？',
      hasGroups: true,
    });
    shell.confirm.textContent = '继续导出';
    const infoHandles: HelpTipHandle[] = [];
    appendGroup(
      shell.details!,
      {
        label: '未能加载的图片',
        count: images.length,
        hint: '',
        reason: '导出时无法读取这些图片。',
        advice: '请检查图片地址是否可以访问；继续导出将接受缺图。',
        code: '',
        paths: images,
        pathLabel: '未内嵌内容：',
      },
      0,
      infoHandles,
    );
    shell.actions.append(shell.cancel, shell.confirm);
    const closeOpenInfo = (): void => {
      for (const handle of infoHandles) handle.close();
    };
    window.addEventListener('scroll', closeOpenInfo, true);
    window.addEventListener('resize', closeOpenInfo);
    let modal: ModalHandle | null = null;
    const close = (result: boolean): void => {
      activeExportConfirm.delete(dismiss);
      window.removeEventListener('scroll', closeOpenInfo, true);
      window.removeEventListener('resize', closeOpenInfo);
      for (const handle of infoHandles) handle.dispose();
      shell.overlay.remove();
      modal?.close();
      resolve(result);
    };
    const dismiss = (): void => close(false);
    activeExportConfirm.add(dismiss);
    shell.cancel.addEventListener('click', () => close(false));
    shell.confirm.addEventListener('click', () => close(true));
    document.body.appendChild(shell.overlay);
    modal = openModal({
      id: 'export-confirm',
      overlay: shell.overlay,
      dialog: shell.dialog,
      initialFocus: shell.dialog,
      returnFocus,
      onDismiss: () => close(false),
    });
  });
}
