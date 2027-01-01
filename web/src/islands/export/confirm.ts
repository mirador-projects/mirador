import { createCopyGlyph, copyWithFeedback } from '../../copy-feedback';
import { showToast } from '../../utils';
import { bindHelpTip, createInfoGlyph, type HelpTipHandle } from '../../help-tip';
import { openModal, type ModalHandle } from '../../ui/modal';
import type { ExportIssues, ExportLinkIssue } from './embed';

interface ExportIssueGroup {
  label: string;
  hint: string;
  reason: string;
  advice: string;
  code: string;
  paths: string[];
}

interface ExportIssueReport {
  subtitle: string;
  message: string;
  groups: ExportIssueGroup[];
  feedback: string;
}

function formatExportLimitBytes(bytes: number): string {
  if (bytes <= 0) return '不限制';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} ${units[unit]}`;
}

function buildExportLinkIssueGroups(
  linkIssues: ExportLinkIssue[],
  maxBytes: number,
  maxPages: number,
  maxDepth: number,
): ExportIssueGroup[] {
  const groups = new Map<string, ExportIssueGroup>();
  for (const issue of linkIssues) {
    let key = issue.reason as string;
    let label = '';
    let hint = '';
    let reason = '';
    let advice = '';
    let code = '';
    if (issue.reason === 'http') {
      const status = issue.status ?? 0;
      key = `http:${status}`;
      code = status ? `HTTP ${status}` : 'HTTP 请求失败';
      if (status === 404) {
        label = '文档不存在或已移动';
        reason = '导出时需要读取该链接指向的文档，但服务器上没有找到它。该情况与导出设置无关。';
        advice = '请检查文档中的链接是否正确。如果这是站点内容问题，可反馈给文档维护者或站点管理员。';
      } else if (status === 401 || status === 403) {
        label = '没有访问权限';
        reason = '导出时没有权限读取该链接指向的文档。';
        advice = '请确认该链接是否需要登录或授权；如为公开文档，可将此信息反馈给站点管理员检查访问权限。';
      } else if (status >= 500) {
        label = '服务器暂时无法响应';
        reason = '服务器暂时无法响应读取该链接的请求。';
        advice = '请稍后重试；若问题持续，可将此信息反馈给站点管理员。';
      } else {
        label = '链接暂时无法访问';
        reason = '导出时无法读取该链接指向的文档。';
        advice = '请稍后重试；若问题持续，可将此信息反馈给站点管理员。';
      }
    } else if (issue.reason === 'network') {
      label = '网络连接失败';
      reason = '导出时未能连接到服务器。';
      advice = '请检查网络后重试；若问题持续，可将此信息反馈给站点管理员。';
    } else if (issue.reason === 'missing-content') {
      label = '页面中没有可导出的正文';
      reason = '该链接返回的页面中没有可供导出的正文内容。';
      advice = '请确认链接指向的是 Markdown 文档、HTML 页面或目录。';
    } else if (issue.reason === 'not-directory') {
      label = '链接目标不是文档或目录';
      reason = '该链接没有返回目录页面，无法作为目录内容内嵌。';
      advice = '请检查该链接是否正确。';
    } else if (issue.reason === 'page-limit') {
      label = '超过单文件页数上限';
      hint = `导出最大页数：当前 ${maxPages === 0 ? '不限制' : maxPages}（可在设置页「导出」分组调整）`;
      reason = '为保证导出的单文件可以正常打开，最多内嵌指定数量的链接文档；超出的文档将保留原地址。';
      advice = '可在设置页「导出」调高「导出最大页数」后重试，或改用导出离线包。';
    } else if (issue.reason === 'depth-limit') {
      label = '超过导出深度上限';
      hint = `导出最大深度：当前 ${maxDepth === 0 ? '不限制' : maxDepth}（可在设置页「导出」分组调整）`;
      reason = '链接文档的嵌套层级超过了导出最大深度，超出的文档将保留原地址。';
      advice = '可在设置页「导出」调高「导出最大深度」后重试，或改用导出离线包。';
    } else if (issue.reason === 'budget') {
      label = '超出导出资源上限';
      hint = `导出资源上限：当前 ${formatExportLimitBytes(maxBytes)}（可在设置页「导出」分组调整）`;
      reason = '导出时内嵌资源的总大小超过了导出资源上限，超出部分将保留原地址。';
      advice = '可在设置页「导出」调高「导出资源上限」后重试，或改用导出离线包。';
    }
    let group = groups.get(key);
    if (!group) {
      group = { label, hint, reason, advice, code, paths: [] };
      groups.set(key, group);
    }
    if (!group.paths.includes(issue.path)) group.paths.push(issue.path);
  }
  return [...groups.values()];
}

export function exportIssuesMessage(
  issues: ExportIssues,
  maxBytes: number,
  maxPages: number,
  maxDepth: number,
): ExportIssueReport | null {
  const parts: string[] = [];
  if (issues.images > 0) parts.push(`${issues.images} 张图片`);
  if (issues.styles > 0) parts.push(`${issues.styles} 项样式资源`);
  if (issues.scripts > 0) parts.push(`${issues.scripts} 个脚本`);
  if (issues.pages > 0) parts.push(`${issues.pages} 篇链接文档`);
  if (issues.media > 0) parts.push(`${issues.media} 个音视频`);
  if (parts.length === 0) return null;
  const reasons: string[] = [];
  if (issues.budgetExceeded) reasons.push('超出导出大小上限');
  if (issues.limitReached) reasons.push('超过链接文档页数或深度限制');
  const reason = reasons.length > 0 ? `（${reasons.join('，')}）` : '';
  const groups = buildExportLinkIssueGroups(issues.linkIssues, maxBytes, maxPages, maxDepth);
  if (issues.budgetExceeded && !groups.some((group) => group.label === '超出导出资源上限')) {
    groups.push({
      label: '部分资源超出导出资源上限',
      hint: `导出资源上限：当前 ${formatExportLimitBytes(maxBytes)}（可在设置页「导出」分组调整）`,
      reason: '部分图片、样式表、脚本或音视频资源超出导出资源上限，未能内嵌，将保留原地址。',
      advice: '可在设置页「导出」调高「导出资源上限」后重试，或改用导出离线包。',
      code: '',
      paths: [],
    });
  }
  const feedback = [
    '单文件 HTML 导出未内嵌内容反馈',
    `来源页面：${window.location.origin}${window.location.pathname}`,
    '',
    ...groups.flatMap((group) => [
      `【${group.label}】`,
      `原因：${group.reason}`,
      `建议：${group.advice}`,
      ...(group.code ? [`诊断信息：${group.code}`] : []),
      ...(group.paths.length ? ['未内嵌链接：', ...group.paths.map((path) => `- ${path}`)] : []),
      '',
    ]),
    `未内嵌汇总：${parts.join('、')}`,
    `导出设置：导出资源上限 ${formatExportLimitBytes(maxBytes)}；导出最大页数 ${maxPages === 0 ? '不限制' : maxPages}；导出最大深度 ${maxDepth === 0 ? '不限制' : maxDepth}`,
  ].join('\n');
  return {
    subtitle: `有 ${parts.join('、')}未内嵌${reason}。`,
    message: '继续导出会保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？',
    groups,
    feedback,
  };
}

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

export function confirmPartialExport(
  report: ExportIssueReport,
  returnFocus: HTMLElement | null,
): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'export-confirm-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'export-confirm';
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
    iconGlyph.setAttribute('data-icon', 'error');
    icon.appendChild(iconGlyph);
    const heading = document.createElement('div');
    heading.className = 'export-confirm-heading';
    const title = document.createElement('h2');
    title.className = 'export-confirm-title';
    title.id = 'export-confirm-title';
    title.textContent = '部分内容未内嵌';
    const subtitle = document.createElement('p');
    subtitle.className = 'export-confirm-desc';
    subtitle.id = 'export-confirm-subtitle';
    subtitle.textContent = report.subtitle;
    heading.append(title, subtitle);
    head.append(icon, heading);
    const text = document.createElement('p');
    text.className = 'export-confirm-message';
    text.id = 'export-confirm-message';
    text.textContent = report.message;
    const details = document.createElement('div');
    details.className = 'export-confirm-groups';
    details.id = 'export-confirm-groups';
    const infoHandles: HelpTipHandle[] = [];
    report.groups.forEach((group, index) => {
      const section = document.createElement('section');
      section.className = 'export-confirm-group';
      const head = document.createElement('div');
      head.className = 'export-confirm-group-head';
      const heading = document.createElement('h3');
      heading.className = 'export-confirm-group-title';
      heading.textContent = group.paths.length > 0 ? `${group.label}（${group.paths.length}）` : group.label;
      const info = document.createElement('span');
      info.className = 'settings-help export-confirm-info';
      info.id = `export-confirm-info-${index}`;
      info.tabIndex = 0;
      info.setAttribute('role', 'note');
      info.setAttribute('aria-label', `${group.label}：查看原因与建议`);
      info.appendChild(createInfoGlyph());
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
      const helpText = [
        `原因：${group.reason}`,
        `建议：${group.advice}`,
        ...(group.code ? [`诊断信息：${group.code}`] : []),
      ].join('\n');
      infoHandles.push(bindHelpTip(info, helpText, {
        onOpen: (host, tip) => {
          const rect = host.getBoundingClientRect();
          const width = tip.offsetWidth;
          const height = tip.offsetHeight;
          let left = rect.left - 8;
          if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
          if (left < 8) left = 8;
          let top = rect.bottom + 8;
          if (top + height > window.innerHeight - 8) top = rect.top - height - 8;
          if (top < 8) top = 8;
          tip.style.left = `${Math.round(left)}px`;
          tip.style.top = `${Math.round(top)}px`;
        },
      }));
    });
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
    confirm.textContent = '继续导出';
    if (report.groups.length > 0) actions.appendChild(feedbackCopyButton(report));
    actions.append(cancel, confirm);
    if (report.groups.length > 0) dialog.classList.add('has-details');
    dialog.append(head, text);
    if (report.groups.length > 0) dialog.appendChild(details);
    dialog.appendChild(actions);
    overlay.appendChild(dialog);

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
      overlay.remove();
      modal?.close();
      resolve(result);
    };
    const dismiss = (): void => close(false);
    activeExportConfirm.add(dismiss);
    cancel.addEventListener('click', () => close(false));
    confirm.addEventListener('click', () => close(true));
    document.body.appendChild(overlay);
    modal = openModal({
      id: 'export-confirm',
      overlay,
      dialog,
      initialFocus: dialog,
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
    const overlay = document.createElement('div');
    overlay.className = 'export-confirm-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'export-confirm has-details';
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
    iconGlyph.setAttribute('data-icon', 'error');
    icon.appendChild(iconGlyph);
    const heading = document.createElement('div');
    heading.className = 'export-confirm-heading';
    const title = document.createElement('h2');
    title.className = 'export-confirm-title';
    title.id = 'export-confirm-title';
    title.textContent = '部分图片未能加载';
    const subtitle = document.createElement('p');
    subtitle.className = 'export-confirm-desc';
    subtitle.id = 'export-confirm-subtitle';
    subtitle.textContent = `有 ${images.length} 张图片未能加载，导出后将不会显示。`;
    heading.append(title, subtitle);
    head.append(icon, heading);
    const text = document.createElement('p');
    text.className = 'export-confirm-message';
    text.id = 'export-confirm-message';
    text.textContent = '继续导出会缺少这些图片，仍要导出吗？';
    const details = document.createElement('div');
    details.className = 'export-confirm-groups';
    details.id = 'export-confirm-groups';
    const section = document.createElement('section');
    section.className = 'export-confirm-group';
    const groupHead = document.createElement('div');
    groupHead.className = 'export-confirm-group-head';
    const groupTitle = document.createElement('h3');
    groupTitle.className = 'export-confirm-group-title';
    groupTitle.textContent = `未能加载的图片（${images.length}）`;
    const info = document.createElement('span');
    info.className = 'settings-help export-confirm-info';
    info.id = 'export-confirm-info-0';
    info.tabIndex = 0;
    info.setAttribute('role', 'note');
    info.setAttribute('aria-label', '未能加载的图片：查看原因与建议');
    info.appendChild(createInfoGlyph());
    groupHead.append(groupTitle, info);
    const list = document.createElement('ul');
    list.className = 'export-confirm-paths';
    for (const path of images) {
      const item = document.createElement('li');
      item.textContent = path;
      list.appendChild(item);
    }
    section.append(groupHead, list);
    details.appendChild(section);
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
    confirm.textContent = '继续导出';
    actions.append(cancel, confirm);
    dialog.append(head, text, details, actions);
    overlay.appendChild(dialog);
    const infoHandle = bindHelpTip(
      info,
      '原因：导出时无法读取这些图片。\n建议：请检查图片地址是否可以访问；继续导出将接受缺图。',
      {
        onOpen: (host, tip) => {
          const rect = host.getBoundingClientRect();
          const width = tip.offsetWidth;
          const height = tip.offsetHeight;
          let left = rect.left - 8;
          if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
          if (left < 8) left = 8;
          let top = rect.bottom + 8;
          if (top + height > window.innerHeight - 8) top = rect.top - height - 8;
          if (top < 8) top = 8;
          tip.style.left = `${Math.round(left)}px`;
          tip.style.top = `${Math.round(top)}px`;
        },
      },
    );
    const closeOpenInfo = (): void => infoHandle.close();
    window.addEventListener('scroll', closeOpenInfo, true);
    window.addEventListener('resize', closeOpenInfo);
    let modal: ModalHandle | null = null;
    const close = (result: boolean): void => {
      activeExportConfirm.delete(dismiss);
      window.removeEventListener('scroll', closeOpenInfo, true);
      window.removeEventListener('resize', closeOpenInfo);
      infoHandle.dispose();
      overlay.remove();
      modal?.close();
      resolve(result);
    };
    const dismiss = (): void => close(false);
    activeExportConfirm.add(dismiss);
    cancel.addEventListener('click', () => close(false));
    confirm.addEventListener('click', () => close(true));
    document.body.appendChild(overlay);
    modal = openModal({
      id: 'export-confirm',
      overlay,
      dialog,
      initialFocus: dialog,
      returnFocus,
      onDismiss: () => close(false),
    });
  });
}
