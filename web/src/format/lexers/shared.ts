import type { FormatFamily } from '../families';

export interface RawSpan {
  start: number;
  end: number;
  kind: 'comment' | 'literal';
}

export interface RawMatch {
  end: number;
  kind: 'comment' | 'literal';
}

export interface ScanState {
  lastChar: string;
  word: string;
}

export interface QuoteOptions {
  backslash: boolean;
  doubleEscape: boolean;
  allowNewline: boolean;
}

export function isWhitespaceCode(code: number): boolean {
  return (
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 11 ||
    code === 12 ||
    code === 160 ||
    code === 65279
  );
}

export function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\v' || ch === '\f' || ch === '\u00a0' || ch === '\ufeff';
}

export function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

export function isWordBoundaryBefore(text: string, index: number): boolean {
  return index === 0 || !isWordChar(text[index - 1]);
}

export function atLineStart(text: string, index: number): boolean {
  let i = index - 1;
  while (i >= 0 && text[i] !== '\n' && text[i] !== '\r') {
    if (!isWhitespaceCode(text.charCodeAt(i))) return false;
    i -= 1;
  }
  return true;
}

export function lineEnd(text: string, index: number): number {
  let i = index;
  while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
  return i;
}

export function blockEnd(text: string, index: number, open: string, close: string): number {
  const end = text.indexOf(close, index + open.length);
  return end < 0 ? text.length : end + close.length;
}

export function scanQuoted(text: string, index: number, quote: string, options: QuoteOptions): number | null {
  let i = index + 1;
  while (i < text.length) {
    const ch = text[i];
    if (options.backslash && ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      if (options.doubleEscape && text[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    if (!options.allowNewline && (ch === '\n' || ch === '\r')) return null;
    i += 1;
  }
  return null;
}

export type { FormatFamily };
