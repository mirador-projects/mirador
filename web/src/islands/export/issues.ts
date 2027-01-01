/** Per-item export issue records plus the aggregate counters shown in the confirm dialog. */

export type ExportLinkIssueReason =
  | 'http'
  | 'network'
  | 'missing-content'
  | 'not-directory'
  | 'page-limit'
  | 'depth-limit'
  | 'budget';

export interface ExportLinkIssue {
  path: string;
  reason: ExportLinkIssueReason;
  status?: number;
}

export type ExportResourceKind = 'image' | 'style' | 'script' | 'media' | 'embed' | 'font';

export interface ExportResourceCopy {
  label: string;
  reason: string;
  advice: string;
  code: string;
}

/** Approved product copy for every resource group (shared by help tips and copied feedback). */
export const EXPORT_RESOURCE_COPY: Record<ExportResourceKind, ExportResourceCopy> = {
  image: {
    label: '未能内嵌的图片',
    reason: '导出时无法读取或内嵌这些图片。',
    advice: '请检查图片地址是否可以访问；继续导出会跳过这些图片并保留原地址。',
    code: '',
  },
  style: {
    label: '未能内嵌的样式资源',
    reason: '导出时无法读取或内嵌这些样式资源。',
    advice: '请检查样式资源地址是否可以访问；继续导出会跳过这些样式并保留原地址。',
    code: '',
  },
  script: {
    label: '未能内嵌的脚本',
    reason: '这些脚本无法在单文件 HTML 中内嵌（例如模块脚本、非 JavaScript 脚本或读取失败）。',
    advice: '请确认脚本类型与地址；继续导出会跳过这些脚本并保留原地址。',
    code: '',
  },
  media: {
    label: '无法离线内嵌的媒体或 iframe',
    reason: '音视频、iframe、frame、object、embed 等外部内容无法在单文件 HTML 中离线内嵌。',
    advice: '请改为普通链接或移除后重试；继续导出会保留原地址。',
    code: '',
  },
  embed: {
    label: '无法离线内嵌的媒体或 iframe',
    reason: '音视频、iframe、frame、object、embed 等外部内容无法在单文件 HTML 中离线内嵌。',
    advice: '请改为普通链接或移除后重试；继续导出会保留原地址。',
    code: '',
  },
  font: {
    label: '未能内嵌的字体',
    reason: '导出时无法读取或内嵌正文所需的字体。',
    advice: '请检查字体资源是否可以访问；继续导出会改用系统字体显示。',
    code: '',
  },
};

export interface ExportResourceIssue {
  kind: ExportResourceKind;
  /** Resource path exactly as referenced in the document (never truncated). */
  path: string;
  reason: string;
  advice: string;
  code: string;
  /** True when the byte budget rejected the resource; grouped with the budget group only. */
  budget?: boolean;
}

export interface ExportIssues {
  images: number;
  styles: number;
  scripts: number;
  pages: number;
  /** audio/video element count. */
  media: number;
  /** iframe/frame/object/embed element count. */
  embeds: number;
  fonts: number;
  budgetExceeded: boolean;
  limitReached: boolean;
  linkIssues: ExportLinkIssue[];
  resourceIssues: ExportResourceIssue[];
}

export function createExportIssues(): ExportIssues {
  return {
    images: 0,
    styles: 0,
    scripts: 0,
    pages: 0,
    media: 0,
    embeds: 0,
    fonts: 0,
    budgetExceeded: false,
    limitReached: false,
    linkIssues: [],
    resourceIssues: [],
  };
}

const RESOURCE_COUNTER: Record<ExportResourceKind, keyof Pick<ExportIssues, 'images' | 'styles' | 'scripts' | 'media' | 'embeds' | 'fonts'>> = {
  image: 'images',
  style: 'styles',
  script: 'scripts',
  media: 'media',
  embed: 'embeds',
  font: 'fonts',
};

/** Record one failed resource and bump its aggregate counter. */
export function recordResourceFailure(
  issues: ExportIssues,
  kind: ExportResourceKind,
  path: string,
  options: { budget?: boolean; code?: string } = {},
): void {
  issues[RESOURCE_COUNTER[kind]] += 1;
  const copy = EXPORT_RESOURCE_COPY[kind];
  issues.resourceIssues.push({
    kind,
    path,
    reason: copy.reason,
    advice: copy.advice,
    code: options.code ?? copy.code,
    ...(options.budget ? { budget: true } : {}),
  });
}

/** Record one unembedded linked document and bump the page counter. */
export function recordLinkIssue(issues: ExportIssues, issue: ExportLinkIssue): void {
  issues.pages += 1;
  issues.linkIssues.push(issue);
}
