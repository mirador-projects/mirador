/**
 * Format-family contract shared by option candidates, workers and the server
 * provider mapping (which file formats have which formatter implementations).
 *
 * The 22-family list lives in
 * `web/src/contracts/format-families.json` (shared with Rust); this module is
 * the format-domain facade and never infers a family from parser names or
 * file extensions.
 */
export {
  FORMAT_FAMILIES,
  isFormatFamily,
  type FormatFamily,
} from '../contracts/format-families';
