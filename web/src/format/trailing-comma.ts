/**
 * JS/TS trailing-comma style detection for Prettier options. Not a content
 * gate: it only infers the source's trailing-comma style.
 */
export type TrailingCommaStyle = 'none' | 'es5' | 'all';

function isWhitespaceCode(code: number): boolean {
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

/** 返回 `index` 处逗号后（仅跨空白）紧跟的闭合符；不是闭合符返回空串。 */
function closingBracketAfter(text: string, index: number): string {
  let next = index + 1;
  while (next < text.length && isWhitespaceCode(text.charCodeAt(next))) next += 1;
  const ch = text[next];
  return ch === '}' || ch === ']' || ch === ')' ? ch : '';
}

/** 推断原文的尾逗号风格：有 `)` 前尾逗号即 `all`，否则有 `}`/`]` 前尾逗号即 `es5`，否则 `none`。 */
export function trailingCommaStyle(masked: string): TrailingCommaStyle {
  let es5 = false;
  for (let i = 0; i < masked.length; i += 1) {
    if (masked[i] !== ',') continue;
    const close = closingBracketAfter(masked, i);
    if (close === ')') return 'all';
    if (close === '}' || close === ']') es5 = true;
  }
  return es5 ? 'es5' : 'none';
}
