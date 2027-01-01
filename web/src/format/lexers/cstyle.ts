import type { FormatFamily } from '../families';
import {
  atLineStart,
  blockEnd,
  isWordChar,
  lineEnd,
  scanQuoted,
  type RawMatch,
  type ScanState,
} from './shared';

function isRegexStart(state: ScanState): boolean {
  if (!state.lastChar) return true;
  // `<` 后紧跟 `/` 在 JSX 里是闭合标签（`</div>`），不是正则字面量。
  if (state.lastChar === '<') return false;
  if (state.word) {
    return /^(?:return|case|throw|typeof|instanceof|in|of|delete|void|new|yield|await|else|do)$/.test(
      state.word,
    );
  }
  return '=(:,[!&|?{;+-*%^~<>'.includes(state.lastChar);
}

function scanRegex(text: string, index: number): number | null {
  let i = index + 1;
  let inClass = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      let end = i + 1;
      while (end < text.length && /[A-Za-z]/.test(text[end])) end += 1;
      return end;
    }
    i += 1;
  }
  return null;
}

/** C-style/JS/Java/JSON raw spans (comments, strings, templates, regex). */
export function readCStyleRaw(
  text: string,
  index: number,
  family: FormatFamily,
  state: ScanState,
): RawMatch | null {
  const ch = text[index];
  const next = text[index + 1];
  const json = family === 'json' || family === 'json5' || family === 'jsonc';
  const comments = family !== 'json';
  if (comments && ch === '/' && next === '/') {
    return { end: lineEnd(text, index), kind: 'comment' };
  }
  if (comments && ch === '/' && next === '*') {
    return { end: blockEnd(text, index, '/*', '*/'), kind: 'comment' };
  }
  if (family === 'clike' && ch === '#' && next === '!' && atLineStart(text, index)) {
    return { end: lineEnd(text, index), kind: 'comment' };
  }
  if (family === 'java' && text.startsWith('"""', index)) {
    return { end: blockEnd(text, index, '"""', '"""'), kind: 'literal' };
  }
  if (ch === '"' || ch === "'") {
    const end = scanQuoted(text, index, ch, {
      backslash: true,
      doubleEscape: false,
      allowNewline: false,
    });
    return end == null ? null : { end, kind: 'literal' };
  }
  if (ch === '`' && family === 'clike') {
    const end = scanQuoted(text, index, '`', {
      backslash: true,
      doubleEscape: false,
      allowNewline: true,
    });
    return end == null ? null : { end, kind: 'literal' };
  }
  if (family === 'clike' && ch === '/' && next !== '/' && next !== '*' && isRegexStart(state)) {
    const end = scanRegex(text, index);
    if (end != null) return { end, kind: 'literal' };
  }
  return null;
}

export function maybeTemplate(family: FormatFamily): boolean {
  return family === 'clike';
}

export { isWordChar };
