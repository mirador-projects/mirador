import type { FormatFamily } from '../families';
import { atLineStart, blockEnd, lineEnd, scanQuoted, type RawMatch, type RawSpan } from './shared';

export function yamlBlockScalarSpans(text: string): RawSpan[] {
  const spans: RawSpan[] = [];
  const offsets: number[] = [];
  let pos = 0;
  while (pos <= text.length) {
    offsets.push(pos);
    const nl = text.indexOf('\n', pos);
    if (nl < 0) break;
    pos = nl + 1;
  }
  const lineAt = (index: number): string => {
    const start = offsets[index];
    const end = index + 1 < offsets.length ? offsets[index + 1] : text.length;
    return text.slice(start, end).replace(/\r?\n$/, '');
  };
  const indentOf = (line: string): number => {
    let n = 0;
    while (n < line.length && line[n] === ' ') n += 1;
    return n;
  };
  for (let line = 0; line < offsets.length; line += 1) {
    const current = lineAt(line);
    const trimmed = current.replace(/[ \t]+$/, '');
    if (!/^(?:\s*-\s+)?(?:[^'"#]*:\s+)?[|>][+-]?\d*\s*(?:#.*)?$/.test(trimmed)) continue;
    const base = indentOf(current);
    let endLine = line;
    for (let next = line + 1; next < offsets.length; next += 1) {
      const candidate = lineAt(next);
      if (candidate.trim() === '' || indentOf(candidate) > base) endLine = next;
      else break;
    }
    if (endLine > line) {
      const start = offsets[line + 1];
      const lastEnd = endLine + 1 < offsets.length ? offsets[endLine + 1] : text.length;
      spans.push({ start, end: lastEnd, kind: 'literal' });
    }
    line = endLine;
  }
  return spans;
}

export function readYamlRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  if (ch === '#') return { end: lineEnd(text, index), kind: 'comment' };
  if (ch === "'") {
    const end = scanQuoted(text, index, "'", { backslash: false, doubleEscape: true, allowNewline: true });
    return { end: end == null ? text.length : end, kind: 'literal' };
  }
  if (ch === '"') {
    const end = scanQuoted(text, index, '"', { backslash: true, doubleEscape: false, allowNewline: true });
    return { end: end == null ? text.length : end, kind: 'literal' };
  }
  return null;
}

export function readPropertyRaw(
  text: string,
  index: number,
  family: FormatFamily,
): RawMatch | null {
  const ch = text[index];
  if (family === 'properties') {
    if ((ch === '#' || ch === '!') && atLineStart(text, index)) {
      return { end: lineEnd(text, index), kind: 'comment' };
    }
    if (ch === '\\' && index + 1 < text.length && text[index + 1] !== '\n' && text[index + 1] !== '\r') {
      return { end: index + 2, kind: 'literal' };
    }
    return null;
  }
  if (ch === ';') return { end: lineEnd(text, index), kind: 'comment' };
  if ((ch === '#' || ch === ';') && atLineStart(text, index)) {
    return { end: lineEnd(text, index), kind: 'comment' };
  }
  return null;
}

function fencedBlockEnd(text: string, index: number, run: number, ch: string): number {
  let line = lineEnd(text, index);
  while (line < text.length) {
    if (text[line] === '\n') line += 1;
    else if (text[line] === '\r') line += text[line + 1] === '\n' ? 2 : 1;
    else break;
    const end = lineEnd(text, line);
    const rawLine = text.slice(line, end);
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(rawLine);
    if (match && match[1][0] === ch && match[1].length >= run) {
      return end;
    }
    line = end;
  }
  return text.length;
}

export function readMarkdownRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  if (text.startsWith('<!--', index)) {
    return { end: blockEnd(text, index, '<!--', '-->'), kind: 'comment' };
  }
  if (ch === '`') {
    let run = 1;
    while (text[index + run] === '`') run += 1;
    if (run >= 3 && atLineStart(text, index)) {
      return { end: fencedBlockEnd(text, index, run, ch), kind: 'literal' };
    }
    let cursor = index + run;
    while (cursor < text.length) {
      if (text[cursor] !== '`') {
        cursor += 1;
        continue;
      }
      let closeRun = 1;
      while (text[cursor + closeRun] === '`') closeRun += 1;
      if (closeRun === run) return { end: cursor + closeRun, kind: 'literal' };
      cursor += closeRun;
    }
    return null;
  }
  if (ch === '~' && atLineStart(text, index)) {
    let run = 1;
    while (text[index + run] === '~') run += 1;
    if (run >= 3) {
      return { end: fencedBlockEnd(text, index, run, ch), kind: 'literal' };
    }
  }
  return null;
}

export function readGraphqlRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  if (ch === '#') return { end: lineEnd(text, index), kind: 'comment' };
  if (text.startsWith('"""', index)) {
    return { end: blockEnd(text, index, '"""', '"""'), kind: 'literal' };
  }
  if (ch === '"') {
    const end = scanQuoted(text, index, '"', { backslash: true, doubleEscape: false, allowNewline: false });
    return end == null ? null : { end, kind: 'literal' };
  }
  return null;
}

export function readShellRaw(text: string, index: number): RawMatch | null {
  const ch = text[index];
  if (ch === '#') return { end: lineEnd(text, index), kind: 'comment' };
  if (ch === "'") {
    const end = scanQuoted(text, index, "'", { backslash: false, doubleEscape: false, allowNewline: true });
    return end == null ? null : { end, kind: 'literal' };
  }
  if (ch === '"' || ch === '`') {
    const end = scanQuoted(text, index, ch, { backslash: ch === '"', doubleEscape: false, allowNewline: true });
    return end == null ? null : { end, kind: 'literal' };
  }
  return null;
}
