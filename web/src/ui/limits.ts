/**
 * Shared client-side size thresholds.
 *
 * `HIGHLIGHT_SKIP_CHARS` is the shared code-block highlight skip threshold
 * used by source/code highlighting (`islands/source.ts`, `islands/code.tsx`)
 * and the export pipeline (`export/embed.ts`, `export/assets.ts`): code
 * blocks above 256K characters keep plain text (exports label `高亮已关闭`).
 */
export const HIGHLIGHT_SKIP_CHARS = 256 * 1024;
