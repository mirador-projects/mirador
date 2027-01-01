import { blockEnd, isWordChar, isWordBoundaryBefore, lineEnd, scanQuoted, type RawMatch } from './shared';

function cppRawStringEnd(text: string, index: number): number | null {
  const match = /^(?:u8|u|U|L)?R"/.exec(text.slice(index, index + 8));
  if (!match) return null;
  if (!isWordBoundaryBefore(text, index)) return null;
  const afterQuote = index + match[0].length;
  const paren = text.indexOf('(', afterQuote);
  if (paren < 0) return null;
  const delim = text.slice(afterQuote, paren);
  if (delim.length > 16 || /[\s()\\]/.test(delim)) return null;
  const close = `)${delim}"`;
  const end = text.indexOf(close, paren + 1);
  return end < 0 ? text.length : end + close.length;
}

/** C# verbatim strings `@"..."`, `$@"..."`, `@$"..."` (quotes escape by doubling). */
function verbatimQuoteIndex(text: string, index: number): number | null {
  const ch = text[index];
  if (ch === '@' && text[index + 1] === '"') return index + 1;
  if (ch === '$' && text[index + 1] === '@' && text[index + 2] === '"') return index + 2;
  if (ch === '@' && text[index + 1] === '$' && text[index + 2] === '"') return index + 2;
  return null;
}

function verbatimStringEnd(text: string, quoteIndex: number): number {
  let i = quoteIndex + 1;
  while (i < text.length) {
    if (text[i] === '"') {
      if (text[i + 1] === '"') {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return text.length;
}

function charLiteralEnd(text: string, index: number): number | null {
  let i = index + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === "'") return i + 1;
    if (c === '\n' || c === '\r') return null;
    i += 1;
  }
  return null;
}

/** C / C++ / C# / Protobuf raw spans. */
export function readCFamilyRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  const next = text[index + 1];
  if (ch === '/' && next === '/') return { end: lineEnd(text, index), kind: 'comment' };
  if (ch === '/' && next === '*') return { end: blockEnd(text, index, '/*', '*/'), kind: 'comment' };
  const rawEnd = cppRawStringEnd(text, index);
  if (rawEnd !== null) return { end: rawEnd, kind: 'literal' };
  const verbatimQuote = verbatimQuoteIndex(text, index);
  if (verbatimQuote !== null) return { end: verbatimStringEnd(text, verbatimQuote), kind: 'literal' };
  if (text.startsWith('"""', index)) {
    return { end: blockEnd(text, index, '"""', '"""'), kind: 'literal' };
  }
  if (ch === '"') {
    const end = scanQuoted(text, index, '"', { backslash: true, doubleEscape: false, allowNewline: false });
    return { end: end == null ? lineEnd(text, index) : end, kind: 'literal' };
  }
  if (ch === "'") {
    const end = charLiteralEnd(text, index);
    if (end != null) return { end, kind: 'literal' };
  }
  return null;
}
