/** Shared export progress display contract (no DOM, no pipeline state). */
export const PROGRESS_MIN_INTERVAL_MS = 80;
export const PROGRESS_DETAIL_MAX_CHARS = 72;

/**
 * Normalize a progress detail label for the fixed single-line slot: collapse
 * whitespace, fold inline data URIs to their prefix (never expose the payload),
 * and bound the text to PROGRESS_DETAIL_MAX_CHARS code points.
 */
export function progressDetail(label: string): string {
  let text = label.replace(/\s+/g, ' ').trim();
  const dataAt = text.indexOf('data:');
  if (dataAt >= 0) text = `${text.slice(0, dataAt)}data:…`;
  const chars = Array.from(text);
  if (chars.length <= PROGRESS_DETAIL_MAX_CHARS) return text;
  return `${chars.slice(0, PROGRESS_DETAIL_MAX_CHARS - 1).join('')}…`;
}

/** Approved progress message copy for determinate/indeterminate modes. */
export function progressMessage(indeterminate: boolean, value: number): string {
  return indeterminate ? '正在导出…' : `正在导出… ${Math.round(value * 100)}%`;
}
