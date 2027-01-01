/**
 * Typed client access to the shared format-family contract
 * (`format-families.json`). The JSON list is the single source of the
 * 22 lexical families; the TS union mirrors it and is checked by the
 * cross-layer contract tests.
 */
import manifest from './format-families.json';

export type FormatFamily =
  | 'clike'
  | 'java'
  | 'json'
  | 'json5'
  | 'jsonc'
  | 'css'
  | 'scss'
  | 'less'
  | 'html'
  | 'xml'
  | 'yaml'
  | 'properties'
  | 'ini'
  | 'markdown'
  | 'graphql'
  | 'shell'
  | 'rust'
  | 'go'
  | 'python'
  | 'c-family'
  | 'lua'
  | 'toml';

const MANIFEST_FAMILIES: readonly string[] = manifest.families;
const FAMILY_SET: ReadonlySet<string> = new Set(MANIFEST_FAMILIES);

export const FORMAT_FAMILIES: readonly FormatFamily[] = Object.freeze([
  ...MANIFEST_FAMILIES,
] as FormatFamily[]);

export const INDENTATION_SENSITIVE_FAMILIES: readonly FormatFamily[] =
  Object.freeze(
    (manifest.indentationSensitive as readonly string[]).filter(
      (family): family is FormatFamily => FAMILY_SET.has(family),
    ),
  );

const INDENTATION_SENSITIVE_SET: ReadonlySet<string> = new Set(
  INDENTATION_SENSITIVE_FAMILIES,
);

export function isFormatFamily(value: unknown): value is FormatFamily {
  return typeof value === 'string' && FAMILY_SET.has(value);
}

export function isIndentationSensitive(family: FormatFamily): boolean {
  return INDENTATION_SENSITIVE_SET.has(family);
}
