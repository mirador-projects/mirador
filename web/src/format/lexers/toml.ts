import { lineEnd, scanQuoted, type RawMatch } from './shared';

export function readTomlRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  if (ch === '#') return { end: lineEnd(text, index), kind: 'comment' };
  if (text.startsWith('"""', index)) {
    let i = index + 3;
    while (i < text.length) {
      if (text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
        return { end: i + 3, kind: 'literal' };
      }
      i += 1;
    }
    return { end: text.length, kind: 'literal' };
  }
  if (text.startsWith("'''", index)) {
    const end = text.indexOf("'''", index + 3);
    return { end: end < 0 ? text.length : end + 3, kind: 'literal' };
  }
  if (ch === '"') {
    const end = scanQuoted(text, index, '"', { backslash: true, doubleEscape: false, allowNewline: false });
    return { end: end == null ? lineEnd(text, index) : end, kind: 'literal' };
  }
  if (ch === "'") {
    const end = scanQuoted(text, index, "'", { backslash: false, doubleEscape: false, allowNewline: false });
    return { end: end == null ? lineEnd(text, index) : end, kind: 'literal' };
  }
  return null;
}
