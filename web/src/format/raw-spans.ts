/**
 * Raw (comment/literal) span scanner used only by Prettier style options
 * (quote preference, JS semicolon/quote/trailing-comma inference). It is not a
 * content-preservation gate.
 */
import { isFormatFamily, type FormatFamily } from './families';
import { blockSpans, readRaw, type RawSpan, type ScanState } from './lexers';
import { isWhitespaceChar } from './lexers/shared';

export type { RawSpan };

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

/** All raw (comment/literal) spans for `family`, in source order. */
export function rawSpans(text: string, family: FormatFamily): RawSpan[] {
  if (!isFormatFamily(family)) throw new Error(`unknown format family: ${String(family)}`);
  const spans: RawSpan[] = [];
  const blockAt = new Map<number, number>();
  for (const span of blockSpans(text, family)) blockAt.set(span.start, span.end);
  const state: ScanState = { lastChar: '', word: '' };
  let i = 0;
  while (i < text.length) {
    const blockEndAt = blockAt.get(i);
    if (blockEndAt != null) {
      spans.push({ start: i, end: blockEndAt, kind: 'literal' });
      i = blockEndAt;
      state.lastChar = '';
      state.word = '';
      continue;
    }
    if (isWhitespaceChar(text[i])) {
      i += 1;
      continue;
    }
    const raw = readRaw(text, i, family, state);
    if (raw != null) {
      spans.push({ start: i, end: raw.end, kind: raw.kind });
      state.lastChar = text[raw.end - 1] || '';
      state.word = '';
      i = raw.end;
      continue;
    }
    const ch = text[i];
    if (isWordChar(ch)) state.word += ch;
    else state.word = '';
    state.lastChar = ch;
    i += 1;
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}
