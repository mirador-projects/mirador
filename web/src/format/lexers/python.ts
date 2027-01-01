import { isWordChar, lineEnd, type RawMatch } from './shared';

interface PythonStringStart {
  quoteIndex: number;
  quote: string;
  raw: boolean;
  triple: boolean;
}

/** Optional string prefix (`r`, `b`, `f`, `rb`, `rf`, `br`, `fr`, ...) + quote. */
function pythonStringStart(text: string, index: number): PythonStringStart | null {
  if (index > 0 && isWordChar(text[index - 1])) return null;
  let pos = index;
  let prefix = '';
  while (pos < text.length && prefix.length < 2 && /[rRbBuUfF]/.test(text[pos])) {
    if (prefix.includes(text[pos].toLowerCase())) break;
    prefix += text[pos];
    pos += 1;
  }
  const quote = text[pos];
  if (quote !== '"' && quote !== "'") return null;
  const triple = text[pos + 1] === quote && text[pos + 2] === quote;
  return { quoteIndex: pos, quote, raw: /r/i.test(prefix), triple };
}

/**
 * Python raw spans: `#` comments, single/double quoted strings and triple-quoted
 * strings with optional `r`/`b`/`f`/`u` prefixes. Unterminated literals are
 * kept to end of line/input so the gate never accepts a rewritten literal.
 */
export function readPythonRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  if (ch === '#') return { end: lineEnd(text, index), kind: 'comment' };
  const start = pythonStringStart(text, index);
  if (!start) return null;
  if (start.triple) {
    let i = start.quoteIndex + 3;
    while (i < text.length) {
      if (!start.raw && text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === start.quote && text[i + 1] === start.quote && text[i + 2] === start.quote) {
        return { end: i + 3, kind: 'literal' };
      }
      i += 1;
    }
    return { end: text.length, kind: 'literal' };
  }
  let i = start.quoteIndex + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\n' || c === '\r') break;
    if (!start.raw && c === '\\') {
      i += 2;
      continue;
    }
    if (c === start.quote) return { end: i + 1, kind: 'literal' };
    i += 1;
  }
  return { end: lineEnd(text, index), kind: 'literal' };
}
