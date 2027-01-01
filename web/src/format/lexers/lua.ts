import { lineEnd, scanQuoted, type RawMatch } from './shared';

function longBracket(text: string, index: number): { level: number; contentStart: number } | null {
  if (text[index] !== '[') return null;
  let i = index + 1;
  let level = 0;
  while (text[i] === '=') {
    level += 1;
    i += 1;
  }
  if (text[i] !== '[') return null;
  return { level, contentStart: i + 1 };
}

function longBracketEnd(text: string, contentStart: number, level: number): number {
  const close = ']' + '='.repeat(level) + ']';
  const end = text.indexOf(close, contentStart);
  return end < 0 ? text.length : end + close.length;
}

export function readLuaRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  const next = text[index + 1];
  if (ch === '-' && next === '-') {
    const bracket = longBracket(text, index + 2);
    if (bracket) {
      return { end: longBracketEnd(text, bracket.contentStart, bracket.level), kind: 'comment' };
    }
    return { end: lineEnd(text, index), kind: 'comment' };
  }
  const bracket = longBracket(text, index);
  if (bracket) {
    return { end: longBracketEnd(text, bracket.contentStart, bracket.level), kind: 'literal' };
  }
  if (ch === '"' || ch === "'") {
    const end = scanQuoted(text, index, ch, { backslash: true, doubleEscape: false, allowNewline: false });
    return { end: end == null ? lineEnd(text, index) : end, kind: 'literal' };
  }
  return null;
}
