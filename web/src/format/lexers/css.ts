import type { FormatFamily } from '../families';
import { blockEnd, isWordChar, lineEnd, scanQuoted, type RawMatch } from './shared';

export function readCssRaw(
  text: string,
  index: number,
  family: FormatFamily,
): RawMatch | null {
  const ch = text[index];
  const next = text[index + 1];
  if (ch === '/' && next === '*') return { end: blockEnd(text, index, '/*', '*/'), kind: 'comment' };
  if ((family === 'scss' || family === 'less') && ch === '/' && next === '/') {
    return { end: lineEnd(text, index), kind: 'comment' };
  }
  if (ch === '"' || ch === "'") {
    const end = scanQuoted(text, index, ch, { backslash: true, doubleEscape: false, allowNewline: false });
    return end == null ? null : { end, kind: 'literal' };
  }
  if (ch === '\\') {
    // CSS 转义（如 `\31 `）整体算 raw，避免把转义后用于终止的空格当成可改空白。
    const match = /^\\(?:[0-9a-fA-F]{1,6}\s?|.)/.exec(text.slice(index));
    if (match) return { end: index + match[0].length, kind: 'literal' };
  }
  const lower = text.slice(index, index + 4).toLowerCase();
  if (lower === 'url(' && (index === 0 || !isWordChar(text[index - 1]))) {
    let i = index + 4;
    let depth = 1;
    while (i < text.length && depth > 0) {
      const c = text[i];
      if (c === '"' || c === "'") {
        const end = scanQuoted(text, i, c, { backslash: true, doubleEscape: false, allowNewline: false });
        i = end == null ? i + 1 : end;
        continue;
      }
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      i += 1;
    }
    return { end: i, kind: 'literal' };
  }
  return null;
}
