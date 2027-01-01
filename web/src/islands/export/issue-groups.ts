/** Build the confirmed partial-export report: subtitle, groups, help copy and feedback. */
import {
  EXPORT_RESOURCE_COPY,
  type ExportIssues,
  type ExportLinkIssue,
  type ExportResourceIssue,
} from './issues';

export interface ExportIssueGroup {
  label: string;
  /** Number shown in the group title; 0 omits the count. */
  count: number;
  hint: string;
  reason: string;
  advice: string;
  code: string;
  paths: string[];
  pathLabel: '未内嵌链接：' | '未内嵌内容：';
}

export interface ExportIssueReport {
  subtitle: string;
  message: string;
  groups: ExportIssueGroup[];
  feedback: string;
}

export function formatExportLimitBytes(bytes: number): string {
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
      group = { label, count: 0, hint, reason, advice, code, paths: [], pathLabel: '未内嵌链接：' };
      groups.set(key, group);
    }
    if (!group.paths.includes(issue.path)) {
      group.paths.push(issue.path);
      group.count += 1;
    }
  }
  return [...groups.values()];
}

function resourceGroup(entries: ExportResourceIssue[]): ExportIssueGroup {
  const copy = EXPORT_RESOURCE_COPY[entries[0].kind];
  return {
    label: copy.label,
    count: entries.length,
    hint: '',
    reason: copy.reason,
    advice: copy.advice,
    code: copy.code,
    paths: entries.map((entry) => entry.path),
    pathLabel: '未内嵌内容：',
  };
}

function resourceBudgetGroup(entries: ExportResourceIssue[], maxBytes: number): ExportIssueGroup {
  return {
    label: '部分资源超出导出资源上限',
    count: entries.length,
    hint: `导出资源上限：当前 ${formatExportLimitBytes(maxBytes)}（可在设置页「导出」分组调整）`,
    reason: '部分图片、样式表、脚本或音视频资源超出导出资源上限，未能内嵌，将保留原地址。',
    advice: '可在设置页「导出」调高「导出资源上限」后重试，或改用导出离线包。',
    code: '',
    paths: entries.map((entry) => entry.path),
    pathLabel: '未内嵌内容：',
  };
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
  if (issues.embeds > 0) parts.push(`${issues.media + issues.embeds} 个媒体或嵌入内容`);
  else if (issues.media > 0) parts.push(`${issues.media} 个音视频`);
  if (issues.fonts > 0) parts.push(`${issues.fonts} 个字体资源`);
  if (parts.length === 0) return null;
  const reasons: string[] = [];
  if (issues.budgetExceeded) reasons.push('超出导出大小上限');
  if (issues.limitReached) reasons.push('超过链接文档页数或深度限制');
  const reason = reasons.length > 0 ? `（${reasons.join('，')}）` : '';
  const nonBudget = issues.resourceIssues.filter((issue) => !issue.budget);
  const groups: ExportIssueGroup[] = [];
  for (const kind of ['image', 'style', 'script'] as const) {
    const entries = nonBudget.filter((issue) => issue.kind === kind);
    if (entries.length > 0) groups.push(resourceGroup(entries));
  }
  groups.push(...buildExportLinkIssueGroups(issues.linkIssues, maxBytes, maxPages, maxDepth));
  const mediaEntries = nonBudget.filter((issue) => issue.kind === 'media' || issue.kind === 'embed');
  if (mediaEntries.length > 0) groups.push(resourceGroup(mediaEntries));
  const fontEntries = nonBudget.filter((issue) => issue.kind === 'font');
  if (fontEntries.length > 0) groups.push(resourceGroup(fontEntries));
  const budgetEntries = issues.resourceIssues.filter((issue) => issue.budget);
  if (budgetEntries.length > 0) {
    groups.push(resourceBudgetGroup(budgetEntries, maxBytes));
  } else if (
    issues.budgetExceeded &&
    !groups.some((group) => group.label === '超出导出资源上限' || group.label === '部分资源超出导出资源上限')
  ) {
    groups.push(resourceBudgetGroup([], maxBytes));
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
      ...(group.paths.length ? [group.pathLabel, ...group.paths.map((path) => `- ${path}`)] : []),
      '',
    ]),
    `未内嵌汇总：${parts.join('、')}`,
    `导出设置：导出资源上限 ${formatExportLimitBytes(maxBytes)}；导出最大页数 ${maxPages === 0 ? '不限制' : maxPages}；导出最大深度 ${maxDepth === 0 ? '不限制' : maxDepth}`,
  ].join('\n');
  return {
    subtitle: `有 ${parts.join('、')}未内嵌${reason}。`,
    message: '继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？',
    groups,
    feedback,
  };
}
