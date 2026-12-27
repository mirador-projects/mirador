/**
 * 按语言家族声明的「格式等价」规则表。
 *
 * 内容保持门只允许空白变化；除此之外，仅当某个家族显式声明了规则且规则命中
 * 原文当前位置时，该处的非空白字符才可被格式化器增删。规则表是唯一入口：
 * 目前只有 `clike`（JS/TS）声明一条 `js-trailing-comma`，其它家族列表为空，
 * 因此 JSON 尾逗号、非尾逗号等不会被放行。
 *
 * `FormatFamily` 只做 type-only import，`content.ts` 在运行时 import 本模块，
 * 不会形成运行时循环依赖。
 */
import type { FormatFamily } from './content';
import { isTrailingCommaAt } from './trailing-comma';

export interface EquivalenceRule {
  readonly id: string;
  matches(text: string, index: number): boolean;
}

const JS_TRAILING_COMMA: EquivalenceRule = {
  id: 'js-trailing-comma',
  matches: (text, index) => text[index] === ',' && isTrailingCommaAt(text, index),
};

/** 每个格式家族显式列出等价规则；未列出的家族没有规则，必须视为空数组。 */
export const EQUIVALENCE_RULES: Readonly<Record<FormatFamily, readonly EquivalenceRule[]>> = {
  clike: [JS_TRAILING_COMMA],
  java: [],
  json: [],
  json5: [],
  jsonc: [],
  generic: [],
  css: [],
  scss: [],
  less: [],
  html: [],
  xml: [],
  yaml: [],
  properties: [],
  ini: [],
  markdown: [],
  graphql: [],
  shell: [],
};

/** 某家族声明的等价规则列表（未知家族/未声明时为空）。 */
export function equivalenceRules(family: FormatFamily): readonly EquivalenceRule[] {
  return EQUIVALENCE_RULES[family] ?? [];
}

/** `text[index]` 处是否属于该家族允许被格式化器消除/新增的等价差异。 */
export function isFormattingEquivalent(family: FormatFamily, text: string, index: number): boolean {
  return equivalenceRules(family).some((rule) => rule.matches(text, index));
}

/** 某家族启用的等价规则 id，供测试与规格断言（如 `clike` 含 `js-trailing-comma`）。 */
export function equivalenceRuleIds(family: FormatFamily): string[] {
  return equivalenceRules(family).map((rule) => rule.id);
}
