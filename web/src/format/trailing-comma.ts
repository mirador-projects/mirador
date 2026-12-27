/**
 * JS/TS 尾逗号上下文分析（纯函数）。
 *
 * 内容保持门、`detectJsStyle` 与 Prettier 选项候选共用同一套判断，避免三处
 * 各自用正则近似导致结论不一致：
 * - 逗号后仅空白再遇到 `}`/`]`：数组/对象上下文，属于 Prettier 的 `es5` 模式；
 * - 逗号后仅空白再遇到 `)`：函数参数/调用上下文，只有 `all` 模式才会增删；
 * - 没有任何尾逗号：`none`。
 *
 * `masked` 需先把字符串/注释/模板/正则等 raw 片段替换为**非空白占位符**
 * （见 `content.ts::maskRaw`；不能抹成空格，否则最后一个实参为字符串/模板时，
 * 它前面的分隔逗号会被看成紧邻 `)` 的尾逗号）。`isTrailingCommaAt` 供内容门
 * 在原文上按位置判断；内容门扫描时已先把 raw 片段整体跳过，不会把 raw 内的
 * 闭合符当成尾逗号。
 */

export type TrailingCommaStyle = 'none' | 'es5' | 'all';

const CANDIDATES: Record<TrailingCommaStyle, readonly TrailingCommaStyle[]> = {
  none: ['none', 'es5', 'all'],
  es5: ['es5', 'all', 'none'],
  all: ['all', 'es5', 'none'],
};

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

/** `text[index]` 是逗号且其后仅空白即遇到 `}`/`]`/`)`。 */
export function isTrailingCommaAt(text: string, index: number): boolean {
  return text[index] === ',' && closingBracketAfter(text, index) !== '';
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

/** Prettier 尾逗号候选顺序：最贴近原文风格优先，其余两种依次兜底。 */
export function trailingCommaCandidates(style: TrailingCommaStyle): TrailingCommaStyle[] {
  return [...CANDIDATES[style]];
}
