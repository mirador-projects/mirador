/**
 * Content-preservation gate for formatting (hard gate).
 *
 * Formatting may change whitespace and only the format-equivalence rules a
 * family explicitly declares (currently JS/TS trailing commas before a closing
 * bracket). Comments, string/char/number literals and every other
 * non-whitespace token must stay byte-identical. Any candidate that adds
 * semicolons, changes quotes, reflows comments, reorders tokens or otherwise
 * rewrites content is rejected; callers keep the original text and report a
 * failure. There is no conservative/reflow fallback.
 *
 * The lexical family is always supplied by the caller (the server emits it
 * with each candidate); this module never infers a family from parser names or
 * extensions. `python` (indentation-sensitive) preserves line structure and
 * each non-blank line's leading indentation verbatim; only intra-line and
 * trailing whitespace may change.
 */
import {
  isFormatFamily,
  isIndentationSensitive,
  type FormatFamily,
} from './families';
import { isFormattingEquivalent } from './equivalence';
import { blockSpans, readRaw, type RawSpan, type ScanState } from './lexers';
import { isWhitespaceChar } from './lexers/shared';

export type { RawSpan };

function assertFamily(family: FormatFamily): void {
  if (!isFormatFamily(family)) {
    throw new Error(`unknown format family: ${String(family)}`);
  }
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

/** All raw (comment/literal) spans for `family`, in source order. */
export function rawSpans(text: string, family: FormatFamily): RawSpan[] {
  assertFamily(family);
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

function canonicalWhitespaceInsensitive(text: string, family: FormatFamily): string {
  const blockAt = new Map<number, number>();
  for (const span of blockSpans(text, family)) blockAt.set(span.start, span.end);
  const state: ScanState = { lastChar: '', word: '' };
  const out: string[] = [];
  const pushRaw = (raw: string): void => {
    out.push('\u0000R' + raw.length + ':' + raw);
  };
  let i = 0;
  while (i < text.length) {
    const blockEndAt = blockAt.get(i);
    if (blockEndAt != null) {
      pushRaw(text.slice(i, blockEndAt));
      state.lastChar = '';
      state.word = '';
      i = blockEndAt;
      continue;
    }
    if (isWhitespaceChar(text[i])) {
      i += 1;
      continue;
    }
    const raw = readRaw(text, i, family, state);
    if (raw != null) {
      pushRaw(text.slice(i, raw.end));
      state.lastChar = text[raw.end - 1] || '';
      state.word = '';
      i = raw.end;
      continue;
    }
    const ch = text[i];
    if (isFormattingEquivalent(family, text, i)) {
      state.lastChar = ch;
      state.word = '';
      i += 1;
      continue;
    }
    out.push(ch === '\u0000' ? '\u0000\u0000' : ch);
    if (isWordChar(ch)) state.word += ch;
    else state.word = '';
    state.lastChar = ch;
    i += 1;
  }
  return out.join('');
}

/**
 * Indentation-sensitive families (Python): preserve physical line structure and
 * the exact leading spaces/tabs of every non-blank line. Intra-line whitespace
 * and trailing whitespace are ignored; CRLF/LF are normalized. Raw spans
 * (comments, strings, triple-quoted strings) stay byte-identical.
 */
function canonicalIndentationSensitive(text: string, family: FormatFamily): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  const spans = rawSpans(normalized, family);
  const out: string[] = [];
  let spanIndex = 0;
  let i = 0;
  let atLineStart = true;
  let indent = '';
  const emitIndent = (): void => {
    if (atLineStart) {
      out.push('\u0001I' + indent);
      indent = '';
      atLineStart = false;
    }
  };
  while (i < normalized.length) {
    const span = spans[spanIndex];
    if (span && span.start === i) {
      emitIndent();
      const raw = normalized.slice(span.start, span.end);
      out.push('\u0000R' + raw.length + ':' + raw);
      atLineStart = raw.endsWith('\n');
      if (atLineStart) indent = '';
      i = span.end;
      spanIndex += 1;
      continue;
    }
    const ch = normalized[i];
    if (ch === '\n') {
      out.push('\n');
      atLineStart = true;
      indent = '';
      i += 1;
      continue;
    }
    if (atLineStart && (ch === ' ' || ch === '\t')) {
      indent += ch;
      i += 1;
      continue;
    }
    if (isWhitespaceChar(ch)) {
      i += 1;
      continue;
    }
    emitIndent();
    if (isFormattingEquivalent(family, normalized, i)) {
      i += 1;
      continue;
    }
    out.push(ch === '\u0000' ? '\u0000\u0000' : ch);
    i += 1;
  }
  return out.join('');
}

/** Normalize source/candidate into the family's comparable content token string. */
export function canonicalContent(text: string, family: FormatFamily): string {
  assertFamily(family);
  if (isIndentationSensitive(family)) {
    return canonicalIndentationSensitive(text, family);
  }
  return canonicalWhitespaceInsensitive(text, family);
}

/** Hard gate: true only for whitespace changes plus declared family equivalences. */
export function preservesContent(
  source: string,
  candidate: string,
  family: FormatFamily,
): boolean {
  if (!isFormatFamily(family)) return false;
  if (source === candidate) return true;
  // 文件末尾换行属于排版：源文件以单个换行收尾，而显示/校验时格式化结果可能已
  // 去掉这个换行（含 YAML 块标量尾部的换行）。比较前两侧各去掉一个结尾换行。
  const left = source.replace(/\r?\n$/, '');
  const right = candidate.replace(/\r?\n$/, '');
  return canonicalContent(left, family) === canonicalContent(right, family);
}
