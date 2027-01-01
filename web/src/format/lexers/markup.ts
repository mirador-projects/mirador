import type { FormatFamily } from '../families';
import { blockEnd, scanQuoted, type RawMatch } from './shared';

const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'pre', 'textarea']);

export function readMarkupRaw(
  text: string,
  index: number,
  family: FormatFamily,
): RawMatch | null {
  if (text.startsWith('<!--', index)) {
    return { end: blockEnd(text, index, '<!--', '-->'), kind: 'comment' };
  }
  if (text.startsWith('<![CDATA[', index)) {
    return { end: blockEnd(text, index, '<![CDATA[', ']]>'), kind: 'literal' };
  }
  if (family === 'html' && /^<(script|style|pre|textarea)(?=[\s>])/i.test(text.slice(index, index + 12))) {
    const name = /^<([A-Za-z]+)/.exec(text.slice(index))![1].toLowerCase();
    if (RAW_TEXT_ELEMENTS.has(name)) {
      const lower = text.toLowerCase();
      const closeStart = lower.indexOf(`</${name}`, index + 1);
      if (closeStart < 0) return { end: text.length, kind: 'literal' };
      const closeEnd = text.indexOf('>', closeStart);
      return { end: closeEnd < 0 ? text.length : closeEnd + 1, kind: 'literal' };
    }
  }
  const ch = text[index];
  if (ch === '"' || ch === "'") {
    const end = scanQuoted(text, index, ch, { backslash: false, doubleEscape: false, allowNewline: false });
    return end == null ? null : { end, kind: 'literal' };
  }
  return null;
}
