/** Image embedding: fetch same-origin/CORS images and inline them as data URIs. */
import {
  abortError, releaseExportBytes, reserveExportBytes, throwIfAborted,
  type ExportBudget, type ExportTask,
} from './base';
import { recordResourceFailure, type ExportIssues } from './issues';
import {
  blobToDataUrl, imageMimeFromUrl, normalizeImageMime, sniffImageMime,
} from './mime';

export type ImageFailureReason = 'fetch' | 'budget';
export type ImageMissingHandler = (path: string, reason: ImageFailureReason) => void;

type ImageFetchResult = { dataUrl: string } | { failure: ImageFailureReason };

async function fetchImageResult(
  url: string,
  budget: ExportBudget,
  task?: ExportTask,
): Promise<ImageFetchResult> {
  try {
    throwIfAborted(task?.signal);
    const response = await fetch(url, { credentials: 'same-origin', signal: task?.signal });
    throwIfAborted(task?.signal);
    if (!response.ok) return { failure: 'fetch' };
    const rawBlob = await response.blob();
    throwIfAborted(task?.signal);
    let bytes: ArrayBuffer | null = null;
    let mime = normalizeImageMime(rawBlob.type) || imageMimeFromUrl(url);
    if (!mime) {
      bytes = await rawBlob.arrayBuffer();
      mime = sniffImageMime(new Uint8Array(bytes));
    }
    if (!mime) return { failure: 'fetch' };
    const prefix = `data:${mime};base64,`;
    const estimate = prefix.length + 4 * Math.ceil(rawBlob.size / 3);
    if (!reserveExportBytes(budget, estimate)) return { failure: 'budget' };
    try {
      const typed = rawBlob.type === mime
        ? rawBlob
        : new Blob([bytes ?? await rawBlob.arrayBuffer()], { type: mime });
      const dataUrl = await blobToDataUrl(typed);
      throwIfAborted(task?.signal);
      if (!dataUrl.startsWith(prefix)) throw new Error('unexpected data uri');
      if (dataUrl.length > estimate) {
        if (!reserveExportBytes(budget, dataUrl.length - estimate)) {
          releaseExportBytes(budget, estimate);
          return { failure: 'budget' };
        }
      } else if (dataUrl.length < estimate) {
        releaseExportBytes(budget, estimate - dataUrl.length);
      }
      return { dataUrl };
    } catch (error) {
      if (task?.signal?.aborted) throw abortError();
      releaseExportBytes(budget, estimate);
      return { failure: 'fetch' };
    }
  } catch (error) {
    if (task?.signal?.aborted) throw abortError();
    return { failure: 'fetch' };
  }
}

export async function fetchImageAsDataUri(
  url: string,
  budget: ExportBudget,
  task?: ExportTask,
): Promise<string | null> {
  const result = await fetchImageResult(url, budget, task);
  return 'dataUrl' in result ? result.dataUrl : null;
}

export async function rewriteImageUrl(
  value: string,
  base: string,
  budget: ExportBudget,
  onMissing?: ImageMissingHandler,
  task?: ExportTask,
): Promise<string> {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('#') || /^data:/i.test(trimmed)) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:/i.test(trimmed)) return value;
  let resolved: string;
  try {
    resolved = new URL(trimmed, base).href;
  } catch {
    return value;
  }
  const result = await fetchImageResult(resolved, budget, task);
  if ('failure' in result) {
    onMissing?.(trimmed, result.failure);
    return resolved;
  }
  return result.dataUrl;
}

export interface SrcsetCandidate {
  url: string;
  descriptor: string;
}

export function parseSrcset(value: string): SrcsetCandidate[] | null {
  const candidates: SrcsetCandidate[] = [];
  let index = 0;
  const length = value.length;
  while (index < length) {
    while (index < length && (/[\s,]/.test(value[index]))) index += 1;
    if (index >= length) break;
    const start = index;
    const isData = value.slice(index, index + 5).toLowerCase() === 'data:';
    while (index < length && !(isData ? /\s/.test(value[index]) : /[\s,]/.test(value[index]))) index += 1;
    const url = value.slice(start, index);
    if (!url) return null;
    while (index < length && /\s/.test(value[index])) index += 1;
    const descriptorStart = index;
    while (index < length && value[index] !== ',') index += 1;
    const descriptor = value.slice(descriptorStart, index).trim();
    if (index < length && value[index] === ',') index += 1;
    candidates.push({ url, descriptor });
  }
  return candidates.length > 0 ? candidates : null;
}

export async function rewriteSrcset(
  value: string,
  base: string,
  budget: ExportBudget,
  onMissing?: ImageMissingHandler,
  task?: ExportTask,
): Promise<string> {
  const candidates = parseSrcset(value);
  if (!candidates) return value;
  const rewritten: string[] = [];
  for (const candidate of candidates) {
    const url = await rewriteImageUrl(candidate.url, base, budget, onMissing, task);
    rewritten.push(candidate.descriptor ? `${url} ${candidate.descriptor}` : url);
  }
  return rewritten.join(', ');
}

export async function embedImages(
  root: ParentNode,
  base: string,
  budget: ExportBudget,
  issues: ExportIssues,
  task?: ExportTask,
): Promise<void> {
  const markMissing: ImageMissingHandler = (path, reason) => {
    recordResourceFailure(issues, 'image', path, { budget: reason === 'budget' });
  };
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('img[src], img[srcset], picture source[srcset]'));
  for (const node of nodes) {
    throwIfAborted(task?.signal);
    const src = node.getAttribute('src');
    const srcset = node.getAttribute('srcset');
    const label = src ?? srcset ?? '';
    if (label) task?.onResource?.(label);
    if (src !== null) node.setAttribute('src', await rewriteImageUrl(src, base, budget, markMissing, task));
    if (srcset !== null) node.setAttribute('srcset', await rewriteSrcset(srcset, base, budget, markMissing, task));
    throwIfAborted(task?.signal);
  }
}
