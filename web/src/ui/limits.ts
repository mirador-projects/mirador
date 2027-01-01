/**
 * Shared client-side size thresholds.
 *
 * `HIGHLIGHT_SKIP_CHARS` is the shared code-block highlight skip threshold
 * used by source/code highlighting (`islands/source.ts`, `islands/code.tsx`)
 * and the export pipeline (`export/code-blocks.ts`, `export/resources.ts`):
 * code blocks above 256K characters keep plain text (exports label `高亮已关闭`).
 */
import { HIGHLIGHT_SKIP_CHARS as CONTRACT_HIGHLIGHT_SKIP_CHARS } from "../contracts/export-rules";

export const HIGHLIGHT_SKIP_CHARS = CONTRACT_HIGHLIGHT_SKIP_CHARS;
