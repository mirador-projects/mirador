/** Embedded Roboto font faces for single-file export. */
import { assetUrl } from '../../ui/asset-url';
import { blobToDataUrl } from './mime';
import { recordResourceFailure, type ExportIssues } from './issues';

export const exportFontCache = new Map<string, Promise<string | null>>();

export function loadExportFontData(name: string): Promise<string | null> {
  const cached = exportFontCache.get(name);
  if (cached) return cached;
  const task = (async () => {
    try {
      const response = await fetch(assetUrl(name), { credentials: 'same-origin' });
      if (!response.ok) return null;
      return await blobToDataUrl(await response.blob());
    } catch {
      return null;
    }
  })();
  exportFontCache.set(name, task);
  return task;
}

/// 只内嵌导出文档实际会用到的字体：正体总是需要；斜体按 em/i 等元素决定；
/// Roboto Mono 仅在出现代码块/行内代码等元素时内嵌，减小导出体积。
export async function embeddedExportFontFaces(
  needItalic: boolean,
  needMono: boolean,
  issues?: ExportIssues,
): Promise<string> {
  const [normal, italic, mono] = await Promise.all([
    loadExportFontData('roboto-latin-wght-normal.woff2'),
    needItalic ? loadExportFontData('roboto-latin-wght-italic.woff2') : Promise.resolve(null),
    needMono ? loadExportFontData('roboto-mono-latin-wght-normal.woff2') : Promise.resolve(null),
  ]);
  if (issues) {
    if (!normal) recordResourceFailure(issues, 'font', 'roboto-latin-wght-normal.woff2');
    if (needItalic && !italic) recordResourceFailure(issues, 'font', 'roboto-latin-wght-italic.woff2');
    if (needMono && !mono) recordResourceFailure(issues, 'font', 'roboto-mono-latin-wght-normal.woff2');
  }
  if (!normal) return '';
  const faces = [
    `@font-face { font-family: "Roboto"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("${normal}") format("woff2"); }`,
  ];
  if (italic) {
    faces.push(`@font-face { font-family: "Roboto"; font-style: italic; font-weight: 100 900; font-display: swap; src: url("${italic}") format("woff2"); }`);
  }
  if (mono) {
    faces.push(`@font-face { font-family: "Roboto Mono"; font-style: normal; font-weight: 100 700; font-display: swap; src: url("${mono}") format("woff2"); }`);
  }
  return faces.join('\n');
}

export function needsItalicFont(root: ParentNode): boolean {
  return root.querySelector('em, i, cite, var, dfn') !== null;
}

export function needsMonoFont(root: ParentNode): boolean {
  return root.querySelector('code, pre, kbd, samp') !== null;
}
