/** Shared constants, cancellation and byte-budget primitives for export. */
import { EXPORT_DEFAULTS } from '../../contracts/export-rules';
import { DATA_ATTRS } from '../../contracts/dom';

export const MAX_SIDE = 16000;
export const MAX_AREA = 120_000_000;
export const MAX_SCALE = 2;
export const DEFAULT_EXPORT_MAX_BYTES = EXPORT_DEFAULTS.maxBytes;
export const DEFAULT_EXPORT_MAX_PAGES = EXPORT_DEFAULTS.maxPages;
export const DEFAULT_EXPORT_MAX_DEPTH = EXPORT_DEFAULTS.maxDepth;

/** Signal + progress hooks shared by the export pipeline. */
export interface ExportTask {
  signal?: AbortSignal;
  onResource?: (path: string) => void;
}

export function abortError(): DOMException {
  return new DOMException('导出已取消', 'AbortError');
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError')
  );
}

export interface ExportBudget {
  limit: number;
  used: number;
  onExceeded?: () => void;
}

export function createExportBudget(limit: number, onExceeded?: () => void): ExportBudget {
  return { limit, used: 0, onExceeded };
}

export function reserveExportBytes(budget: ExportBudget, bytes: number): boolean {
  if (budget.limit > 0 && budget.used + bytes > budget.limit) {
    budget.onExceeded?.();
    return false;
  }
  budget.used += Math.max(0, bytes);
  return true;
}

export function releaseExportBytes(budget: ExportBudget, bytes: number): void {
  budget.used = Math.max(0, budget.used - Math.max(0, bytes));
}

export function readExportLimit(raw: string | null | undefined, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export function readExportMaxBytes(button: HTMLButtonElement | null): number {
  return readExportLimit(button?.getAttribute(DATA_ATTRS.exportMaxBytes), DEFAULT_EXPORT_MAX_BYTES);
}

export function readExportMaxPages(button: HTMLButtonElement | null): number {
  return readExportLimit(button?.getAttribute(DATA_ATTRS.exportMaxPages), DEFAULT_EXPORT_MAX_PAGES);
}

export function readExportMaxDepth(button: HTMLButtonElement | null): number {
  return readExportLimit(button?.getAttribute(DATA_ATTRS.exportMaxDepth), DEFAULT_EXPORT_MAX_DEPTH);
}
