/**
 * Client-side root-name/path validation shared by the settings roots editor.
 *
 * Mirrors `RootName::parse` and the settings path checks in `src/roots.rs`:
 * trim, dot segments, 24 Unicode code points, forbidden characters, allowed
 * set, reserved names and the exact shared wording. The server remains
 * authoritative; SET-11 covers the client wording against server responses and
 * `ui_12_shell_contract` checks the constants/rules against `src/roots.rs`.
 */

/** Maximum root-name length in Unicode code points (`src/roots.rs`). */
export const MAX_ROOT_NAME_CHARS = 24;

/** Names reserved for origin-level internal paths (`src/roots.rs`). */
export const RESERVED_ROOT_NAMES = new Set([
  "_assets",
  "_format",
  "_nav",
  "_archive",
  "_search",
]);

/**
 * Client-side root-name check with the exact shared wording. Mirrors
 * `RootName::parse`: trim, dot segments, 24 Unicode code points, forbidden
 * characters, allowed set, reserved names. Duplicates are checked per row.
 */
export function validateRootName(raw: string): string {
  const name = raw.trim();
  if (!name) return "根名不能为空。";
  if (name === "." || name === "..") return "根名不能是 . 或 ..。";
  if (Array.from(name).length > MAX_ROOT_NAME_CHARS) {
    return "根名不能超过 24 个字符。";
  }
  if (/[/\\:\u0000-\u001f\u007f-\u009f]/.test(name)) {
    return "根名不能包含 /、\\、: 或控制字符。";
  }
  if (!/^[\p{Alphabetic}\p{N} _.-]+$/u.test(name)) {
    return "根名只能包含中文、字母、数字、空格与 - _ .。";
  }
  if (RESERVED_ROOT_NAMES.has(name)) {
    return `根名「${name}」是保留名称，请换一个名称。`;
  }
  return "";
}

/** Path checks that need no filesystem access (the server canonicalizes). */
export function validateRootPath(raw: string): string {
  return raw.trim() ? "" : "根目录不能为空";
}
