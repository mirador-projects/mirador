/**
 * Prettier option candidates: derive candidates from the original style
 * (semicolons, quotes, trailing commas, arrow parens), then let the shared
 * content-preservation gate validate each one. `clike` has 5 groups: original
 * style → flipped semicolons → flipped quotes → trailing-comma candidates 2/3
 * (covering `none`/`es5`/`all`, closest to the original first). Options only
 * affect layout; any candidate that still rewrites content is rejected by
 * `preservesContent`, and the worker keeps trying the next candidate. There is
 * no conservative fallback: when every candidate is rejected the caller keeps
 * the original text and reports a content failure.
 *
 * The lexical family is supplied explicitly by the caller (never inferred from
 * the parser/extension). properties/ini use a huge printWidth so community
 * plugins never wrap long comment URLs or values.
 */
import { isFormatFamily, type FormatFamily } from './families';
import { rawSpans, type RawSpan } from './content';
import { trailingCommaCandidates, trailingCommaStyle } from './trailing-comma';

export type PrettierOptions = Record<string, unknown>;

export interface JsStyle {
  semi: boolean;
  singleQuote: boolean;
  trailingComma: 'none' | 'es5' | 'all';
  arrowParens: 'always' | 'avoid';
  jsxSingleQuote: boolean;
}

const BASE: PrettierOptions = {
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  endOfLine: 'lf',
  embeddedLanguageFormatting: 'off',
};

// properties/ini 的注释与值不允许折行，宽度放到足够大（相当于关闭自动换行）。
const WIDE_PRINT_WIDTH = 1_000_000;

export function singleQuotePreferred(source: string, family: FormatFamily): boolean {
  let single = 0;
  let double = 0;
  for (const span of rawSpans(source, family)) {
    if (span.kind !== 'literal') continue;
    const raw = source.slice(span.start, span.end);
    if (raw.startsWith("'")) single += 1;
    else if (raw.startsWith('"')) double += 1;
  }
  return single > 0 && double === 0;
}

function maskRaw(text: string, spans: RawSpan[], fill = ' '): string {
  const chars = text.split('');
  for (const span of spans) {
    for (let i = span.start; i < span.end; i += 1) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = fill;
    }
  }
  return chars.join('');
}

/** Infer Prettier's JS style options from the original source. */
export function detectJsStyle(source: string): JsStyle {
  const spans = rawSpans(source, 'clike');
  // Trailing-comma analysis must treat a raw span as an existing token: filling
  // with spaces would make a trailing string/template argument disappear and a
  // separator comma look like a trailing comma before `)`.
  const masked = maskRaw(source, spans, '\u0001');
  const codeMasked = maskRaw(source, spans);
  let single = 0;
  let double = 0;
  for (const span of spans) {
    if (span.kind !== 'literal') continue;
    const raw = source.slice(span.start, span.end);
    if (raw.startsWith("'")) single += 1;
    else if (raw.startsWith('"')) double += 1;
  }
  let semi = false;
  let paren = 0;
  for (let i = 0; i < codeMasked.length; i += 1) {
    const ch = codeMasked[i];
    if (ch === '(') paren += 1;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === ';' && paren === 0) {
      semi = true;
      break;
    }
  }
  const trailing = trailingCommaStyle(masked);
  const avoidArrow = /(?:^|[=(,:;!&|?{}\s])([A-Za-z_$][\w$]*)\s*=>/.test(codeMasked);
  const quote = single > 0 && double === 0;
  return {
    semi,
    singleQuote: quote,
    trailingComma: trailing,
    arrowParens: avoidArrow ? 'avoid' : 'always',
    jsxSingleQuote: quote,
  };
}

/** Return candidate options from closest-to-source style to later fallbacks. */
export function prettierOptionCandidates(
  source: string,
  family: FormatFamily,
  parser: string,
): PrettierOptions[] {
  if (!isFormatFamily(family)) {
    throw new Error(`unknown format family: ${String(family)}`);
  }
  switch (family) {
    case 'clike': {
      const style = detectJsStyle(source);
      const trailing = trailingCommaCandidates(style.trailingComma);
      const base: PrettierOptions = {
        ...BASE,
        semi: style.semi,
        singleQuote: style.singleQuote,
        jsxSingleQuote: style.jsxSingleQuote,
        trailingComma: style.trailingComma,
        arrowParens: style.arrowParens,
        quoteProps: 'preserve',
      };
      return [
        base,
        { ...base, semi: !style.semi },
        { ...base, singleQuote: !style.singleQuote, jsxSingleQuote: !style.jsxSingleQuote },
        { ...base, trailingComma: trailing[1] },
        { ...base, trailingComma: trailing[2] },
      ];
    }
    case 'json':
    case 'json5':
    case 'jsonc':
    case 'java':
    case 'graphql':
    case 'shell':
    case 'rust':
    case 'go':
    case 'python':
    case 'c-family':
    case 'lua':
    case 'toml':
      return [BASE];
    case 'css':
    case 'scss':
    case 'less': {
      const quote = singleQuotePreferred(source, family);
      return [
        { ...BASE, singleQuote: quote },
        { ...BASE, singleQuote: !quote },
      ];
    }
    case 'html': {
      const quote = singleQuotePreferred(source, family);
      const list: PrettierOptions[] = [
        { ...BASE, singleQuote: quote },
        { ...BASE, singleQuote: !quote },
      ];
      if (parser === 'svelte') {
        // Svelte 4 插件在 embeddedLanguageFormatting=off 时可能抛错；再给一个默认候选，
        // 它改写了脚本内容的话同样会被内容保持门拦下。
        list.push({ ...BASE, singleQuote: quote, embeddedLanguageFormatting: 'auto' });
      }
      return list;
    }
    case 'markdown':
      return [BASE];
    case 'yaml': {
      const quote = singleQuotePreferred(source, family);
      return [
        { ...BASE, singleQuote: quote },
        { ...BASE, singleQuote: !quote },
      ];
    }
    case 'xml':
      return [
        { ...BASE, xmlWhitespaceSensitivity: 'ignore' },
        { ...BASE, xmlWhitespaceSensitivity: 'strict' },
      ];
    case 'properties':
    case 'ini':
      return [{ ...BASE, printWidth: WIDE_PRINT_WIDTH }];
    default: {
      const exhaustive: never = family;
      return exhaustive;
    }
  }
}
