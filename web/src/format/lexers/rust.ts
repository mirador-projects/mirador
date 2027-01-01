import {
  isWordBoundaryBefore,
  lineEnd,
  scanQuoted,
  type RawMatch,
} from './shared';

function nestedBlockCommentEnd(text: string, index: number): number {
  let depth = 1;
  let i = index + 2;
  while (i < text.length && depth > 0) {
    if (text[i] === '/' && text[i + 1] === '*') {
      depth += 1;
      i += 2;
    } else if (text[i] === '*' && text[i + 1] === '/') {
      depth -= 1;
      i += 2;
    } else {
      i += 1;
    }
  }
  return i;
}

/**
 * Rust raw strings: `r"..."`, `r#"..."#`, `br#"..."#`, `cr#"..."#`,
 * optionally prefixed by `b`/`c` before the `r`. Raw identifiers (`r#foo`) do
 * not match because the character after the hash run is not a quote.
 */
function rustRawStringEnd(text: string, index: number): number | null {
  if (!isWordBoundaryBefore(text, index)) return null;
  let pos = index;
  const first = text[pos];
  if (first === 'b' || first === 'c') {
    if (text[pos + 1] !== 'r') return null;
    pos += 2;
  } else if (first === 'r') {
    pos += 1;
  } else {
    return null;
  }
  let hashes = 0;
  while (text[pos + hashes] === '#') hashes += 1;
  if (text[pos + hashes] !== '"') return null;
  const close = '"' + '#'.repeat(hashes);
  const end = text.indexOf(close, pos + hashes + 1);
  return end < 0 ? text.length : end + close.length;
}

/**
 * Rust char literal: `'x'`, `'\n'`, `'\u{1F600}'`, `b'x'`. Lifetimes (`'a`, `'static`)
 * have no closing quote directly after the single character and return null.
 */
function rustCharLiteralEnd(text: string, index: number): number | null {
  if (text[index] !== "'") return null;
  const next = text[index + 1];
  if (next === undefined || next === '\n' || next === '\r' || next === "'") return null;
  if (next === '\\') {
    let i = index + 2;
    while (i < text.length && i - index <= 16) {
      const c = text[i];
      if (c === '\n' || c === '\r') return null;
      if (c === "'") return i + 1;
      i += 1;
    }
    return null;
  }
  const cp = text.codePointAt(index + 1);
  if (cp === undefined) return null;
  const len = cp > 0xffff ? 2 : 1;
  return text[index + 1 + len] === "'" ? index + 2 + len : null;
}

export function readRustRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  const next = text[index + 1];
  if (ch === '/' && next === '/') return { end: lineEnd(text, index), kind: 'comment' };
  if (ch === '/' && next === '*') return { end: nestedBlockCommentEnd(text, index), kind: 'comment' };
  const rawEnd = rustRawStringEnd(text, index);
  if (rawEnd !== null) return { end: rawEnd, kind: 'literal' };
  if (ch === '"') {
    const end = scanQuoted(text, index, '"', { backslash: true, doubleEscape: false, allowNewline: true });
    return { end: end == null ? text.length : end, kind: 'literal' };
  }
  if (ch === "'") {
    const end = rustCharLiteralEnd(text, index);
    if (end != null) return { end, kind: 'literal' };
  }
  return null;
}
