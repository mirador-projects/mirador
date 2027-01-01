/**
 * Format-family contract used by the content-preservation gate, equivalence
 * rules, option candidates and workers.
 *
 * The 22-family list and the indentation-sensitive set live in
 * `web/src/contracts/format-families.json` (shared with Rust); this module is
 * the format-domain facade and never infers a family from parser names or
 * file extensions.
 */
export {
  FORMAT_FAMILIES,
  INDENTATION_SENSITIVE_FAMILIES,
  isFormatFamily,
  isIndentationSensitive,
  type FormatFamily,
} from '../contracts/format-families';
