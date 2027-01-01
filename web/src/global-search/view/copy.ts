// Search copy, window sizes and row-height fallback shared by the view modules.

import type { SearchFailure } from "./types";

/** Rows rendered beyond the viewport on each side. */
export const SEARCH_FLAT_BUFFER = 6;
/** Display window starts this many characters before the first match. */
export const SEARCH_SNIPPET_BEFORE = 24;
/** Display window shows at most about this many characters of the full line. */
export const SEARCH_SNIPPET_CHARS = 280;
/** Name-row path window starts this many characters before the first match. */
export const SEARCH_NAME_BEFORE = 12;
/** Name-row path window shows at most about this many characters. */
export const SEARCH_NAME_CHARS = 160;
/** Fallback row height when `--gs-flat-row-h` cannot be read (matches base CSS). */
export const SEARCH_FLAT_ROW_FALLBACK = 44;

export const SEARCH_COPY = {
  title: '搜索',
  close: '关闭搜索',
  tabsLabel: '搜索范围',
  scopeLabel: { name: '名称', content: '内容' },
  name: {
    input: '搜索文件名或目录名',
    empty: '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。',
    noResults: '没有找到匹配的文件或目录。',
    foot: 'Enter 搜索 · Esc 关闭',
    summaryFound: (count: number) => `找到 ${count} 个结果`,
    summaryStreaming: (count: number) => `已找到 ${count} 个结果`,
  },
  content: {
    input: '搜索文件内容',
    empty: '输入关键词，按 Enter 或点击搜索，搜索文件内容。',
    noResults: '没有找到匹配的内容。',
    foot: 'Enter 搜索 · Esc 关闭',
    summaryFound: (count: number) => `找到 ${count} 条匹配`,
    summaryStreaming: (count: number) => `已找到 ${count} 条匹配`,
  },
  loading: '正在搜索…',
  failure: '搜索失败，请重试。',
  busy: '当前操作较多，请稍后重试。',
  retry: '重试',
} as const;

/** Pick the failure copy: busy (HTTP 503) or the generic search failure copy. */
export function failureText(failure: SearchFailure): string {
  return failure === 'busy' ? SEARCH_COPY.busy : SEARCH_COPY.failure;
}
