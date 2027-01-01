import { blockEnd, lineEnd, scanQuoted, type RawMatch } from './shared';

export function readGoRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  const next = text[index + 1];
  if (ch === '/' && next === '/') return { end: lineEnd(text, index), kind: 'comment' };
  if (ch === '/' && next === '*') return { end: blockEnd(text, index, '/*', '*/'), kind: 'comment' };
  if (ch === '`') {
    const end = text.indexOf('`', index + 1);
    return { end: end < 0 ? text.length : end + 1, kind: 'literal' };
  }
  if (ch === '"' || ch === "'") {
    const end = scanQuoted(text, index, ch, { backslash: true, doubleEscape: false, allowNewline: false });
    return { end: end == null ? lineEnd(text, index) : end, kind: 'literal' };
  }
  return null;
}
