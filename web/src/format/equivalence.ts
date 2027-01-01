/**
 * Per-family formatting-equivalence rules.
 *
 * The content gate only allows whitespace changes unless a family explicitly
 * declares a rule that matches at the current source position. The table is
 * the single entry point: currently only `clike` (JS/TS) declares
 * `js-trailing-comma`; every other family has an empty list, so JSON trailing
 * commas, non-trailing commas and all other non-whitespace changes are
 * rejected.
 */
import type { FormatFamily } from './families';
import { isTrailingCommaAt } from './trailing-comma';

export interface EquivalenceRule {
  readonly id: string;
  matches(text: string, index: number): boolean;
}

const JS_TRAILING_COMMA: EquivalenceRule = {
  id: 'js-trailing-comma',
  matches: (text, index) => text[index] === ',' && isTrailingCommaAt(text, index),
};

/** Every family explicitly lists its rules; unlisted families have none. */
export const EQUIVALENCE_RULES: Readonly<Record<FormatFamily, readonly EquivalenceRule[]>> = {
  clike: [JS_TRAILING_COMMA],
  java: [],
  json: [],
  json5: [],
  jsonc: [],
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
  rust: [],
  go: [],
  python: [],
  'c-family': [],
  lua: [],
  toml: [],
};

/** Declared equivalence rules for a family (unknown/undeclared -> empty). */
export function equivalenceRules(family: FormatFamily): readonly EquivalenceRule[] {
  return EQUIVALENCE_RULES[family] ?? [];
}

/** Whether `text[index]` is an equivalence difference allowed for the family. */
export function isFormattingEquivalent(family: FormatFamily, text: string, index: number): boolean {
  return equivalenceRules(family).some((rule) => rule.matches(text, index));
}

/** Enabled equivalence rule ids for a family (tests/spec assertions). */
export function equivalenceRuleIds(family: FormatFamily): string[] {
  return equivalenceRules(family).map((rule) => rule.id);
}
