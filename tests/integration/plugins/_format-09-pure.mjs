// PLG-09 pure-function matrix: 22-family contract, source-style detection,
// Prettier option candidates and raw-span scanning. Kept in a `_` helper so
// tests/integration/plugins/format.mjs stays under the 1500-line test-file
// budget. Every assertion runs against the real bundled TS modules, never
// against source-string switches.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../../support/harness.mjs';

const CONTRACT = JSON.parse(readFileSync(join(REPO, 'web/src/contracts/format-families.json'), 'utf8'));
const FAMILIES = [...CONTRACT.families].sort();
const BUILD_SOURCE = readFileSync(join(REPO, 'web/build.mjs'), 'utf8');
const FORMAT_TS = readFileSync(join(REPO, 'web/src/format.ts'), 'utf8');

function throws(body) {
  try {
    body();
    return false;
  } catch {
    return true;
  }
}

// Family contract: 22 families, no generic fallback, no indentation-sensitive
// list and no content-gate exports. Formatting never infers a family on its own.
export function assertFormatFamilyMatrix(t, pure) {
  t.eq('format family list is exported by the real module', Array.isArray(pure.FORMAT_FAMILIES), true);
  t.eq('format family list matches the shared contract', [...pure.FORMAT_FAMILIES].sort(), FAMILIES);
  t.eq('22 families are registered', pure.FORMAT_FAMILIES.length, 22);
  t.eq('format family contract has no indentation-sensitive list', [
    'indentationSensitive' in CONTRACT,
    'INDENTATION_SENSITIVE_FAMILIES' in pure,
    'isIndentationSensitive' in pure,
  ], [false, false, false]);
  t.eq('removed content-gate and trailing-comma candidate exports are absent', [
    'preservesContent',
    'canonicalContent',
    'EQUIVALENCE_RULES',
    'equivalenceRuleIds',
    'isFormattingEquivalent',
    'trailingCommaCandidates',
    'isTrailingCommaAt',
  ].filter((name) => name in pure), []);
  t.eq('format.ts no longer carries the content-failure copy', [
    FORMAT_TS.includes('格式化结果会改写文件内容'),
    FORMAT_TS.includes('FORMAT_CONTENT_FAILURE'),
    FORMAT_TS.includes("code === 'content'"),
  ], [false, false, false]);
  for (const family of pure.FORMAT_FAMILIES) {
    t.eq(`isFormatFamily accepts ${family}`, pure.isFormatFamily(family), true);
  }
  const unknown = ['generic', 'babel', 'py', 'rs', 'javascript', 'unknown', '', 'c', 'python3'];
  for (const family of unknown) {
    t.eq(`isFormatFamily rejects ${family || '(empty)'}`, pure.isFormatFamily(family), false);
    t.eq(`unknown family ${family || '(empty)'} throws in prettierOptionCandidates`, throws(() => pure.prettierOptionCandidates('x', family, 'babel')), true);
  }
}

// Prettier option candidates: one source-style candidate per format; only
// Svelte keeps a second embeddedLanguageFormatting compatibility candidate.
const FAMILY_POLICY = [
  { family: 'clike', parser: 'babel', sample: 'const a = 1\n', candidates: 1 },
  { family: 'java', parser: 'java', sample: 'class A { void f() {} }\n', candidates: 1 },
  { family: 'json', parser: 'json', sample: '{"a": 1}\n', candidates: 1 },
  { family: 'json5', parser: 'json5', sample: '{a: 1}\n', candidates: 1 },
  { family: 'jsonc', parser: 'jsonc', sample: '{"a": 1}\n', candidates: 1 },
  { family: 'css', parser: 'css', sample: '.a { color: red; }\n', candidates: 1 },
  { family: 'scss', parser: 'scss', sample: '.a { color: red; }\n', candidates: 1 },
  { family: 'less', parser: 'less', sample: '.a { color: red; }\n', candidates: 1 },
  { family: 'html', parser: 'html', sample: '<div><p>hi</p></div>\n', candidates: 1 },
  { family: 'xml', parser: 'xml', sample: '<r><a x="1"/></r>\n', candidates: 1 },
  { family: 'yaml', parser: 'yaml', sample: 'a: 1\nb:\n  - x\n', candidates: 1 },
  { family: 'properties', parser: 'properties', sample: 'A=1\n', candidates: 1, printWidth: 1_000_000 },
  { family: 'ini', parser: 'ini', sample: 'root=true\n[*]\nindent_size=2\n', candidates: 1, printWidth: 1_000_000 },
  { family: 'markdown', parser: 'markdown', sample: '# T\n\ntext\n', candidates: 1 },
  { family: 'graphql', parser: 'graphql', sample: 'query { a }\n', candidates: 1 },
  { family: 'shell', parser: 'shell', sample: '#!/bin/sh\necho hi\n', candidates: 1 },
  { family: 'rust', parser: 'rust', sample: 'fn main() {}\n', candidates: 1 },
  { family: 'go', parser: 'go', sample: 'package main\n\nfunc main() {}\n', candidates: 1 },
  { family: 'python', parser: 'python', sample: 'def f():\n    return 1\n', candidates: 1 },
  { family: 'c-family', parser: 'c', sample: 'int main() { return 0; }\n', candidates: 1 },
  { family: 'lua', parser: 'lua', sample: 'local x = 1\n', candidates: 1 },
  { family: 'toml', parser: 'toml', sample: 'a = 1\n', candidates: 1 },
];

export function assertPrettierOptionMatrix(t, pure) {
  for (const { family, parser, sample, candidates, printWidth = 100 } of FAMILY_POLICY) {
    const options = pure.prettierOptionCandidates(sample, family, parser);
    t.eq(`${family}: prettierOptionCandidates handles the family`, [Array.isArray(options), options.length, options.every((option) => option && typeof option === 'object')], [true, candidates, true]);
    const first = options[0] || {};
    t.eq(`${family}: first candidate keeps the base formatting policy`, [first.printWidth, first.tabWidth, first.useTabs, first.endOfLine, first.embeddedLanguageFormatting], [printWidth, 2, false, 'lf', 'off']);
  }
  t.eq('format policy matrix covers all 22 families', FAMILY_POLICY.map((entry) => entry.family).sort(), FAMILIES);
  t.eq('every format has a single option candidate', [...new Set(FAMILY_POLICY.map((entry) => pure.prettierOptionCandidates(entry.sample, entry.family, entry.parser).length))], [1]);
  t.eq('clike first candidate keeps quoteProps preserve', pure.prettierOptionCandidates('const a = 1\n', 'clike', 'babel')[0].quoteProps, 'preserve');

  // JS style inference is kept as the single candidate (no flipped fallbacks).
  const style = pure.detectJsStyle("const x = 'a'\n");
  t.eq('detected JS style', [style.semi, style.singleQuote, style.trailingComma, style.arrowParens, style.jsxSingleQuote], [false, true, 'none', 'always', true]);
  const jsOptions = pure.prettierOptionCandidates("const x = 'a'\n", 'clike', 'babel');
  t.eq('clike offers exactly one source-style candidate', jsOptions.length, 1);
  t.eq('first candidate keeps original semi/quote/trailing-comma style', [jsOptions[0].semi, jsOptions[0].singleQuote, jsOptions[0].trailingComma, jsOptions[0].arrowParens], [false, true, 'none', 'always']);
  t.eq('es5 source keeps es5 trailing commas', pure.prettierOptionCandidates('const a = [1, 2,];\n', 'clike', 'babel').map((o) => o.trailingComma), ['es5']);
  t.eq('all source keeps all trailing commas', pure.prettierOptionCandidates('f(a,);\n', 'clike', 'babel').map((o) => o.trailingComma), ['all']);
  t.eq('web/build.mjs mixed trailing comma style is es5', pure.detectJsStyle(BUILD_SOURCE).trailingComma, 'es5');
  t.eq('web/build.mjs single candidate keeps its es5 trailing commas', pure.prettierOptionCandidates(BUILD_SOURCE, 'clike', 'babel').map((o) => o.trailingComma), ['es5']);
  const rawCommas = 'const s = "a,}";\n// b,)\nconst r = /c,]/;\nconst t = `d,}`;\nconst x = 1;\n';
  t.eq('trailing comma analysis ignores commas in strings/comments/regex/templates', pure.detectJsStyle(rawCommas).trailingComma, 'none');
  for (const [label, text, expected] of [
    ['array/object context is es5', 'const a = [1, 2, ];\nconst o = { k: 1, };\n', 'es5'],
    ['call/param context is all', 'f(a, b, );\nfunction g(x, y, ) {}\n', 'all'],
    ['no trailing comma is none', 'const a = [1, 2];\nf(a, b);\n', 'none'],
    ['call context wins over array/object', 'const a = [1, 2,];\nf(a,);\n', 'all'],
  ]) {
    t.eq(`trailing comma style: ${label}`, pure.trailingCommaStyle(text), expected);
  }

  // Quote preference from literals applies to CSS/Markdown/HTML/YAML.
  t.eq('singleQuotePreferred follows literal quotes', [
    pure.singleQuotePreferred(".a { content: 'x'; }\n", 'css'),
    pure.singleQuotePreferred('.a { content: "x"; }\n', 'css'),
  ], [true, false]);
  t.eq('css candidates only set the preferred quote', pure.prettierOptionCandidates(".a { content: 'x'; }\n", 'css', 'css').map((o) => o.singleQuote), [true]);
  t.eq('yaml candidates follow single/double literal quotes', [
    pure.prettierOptionCandidates("a: 'x'\n", 'yaml', 'yaml').map((o) => o.singleQuote),
    pure.prettierOptionCandidates('a: "y"\n', 'yaml', 'yaml').map((o) => o.singleQuote),
  ], [[true], [false]]);
  t.eq('html html parser has one quote-styled candidate', pure.prettierOptionCandidates('<div class="a">x</div>\n', 'html', 'html').map((o) => [o.singleQuote, o.embeddedLanguageFormatting]), [[false, 'off']]);
  t.eq('svelte html candidate adds an embedded-formatting compatibility fallback', [
    pure.prettierOptionCandidates('<script>let a=1;</script>', 'html', 'svelte').length,
    pure.prettierOptionCandidates('<script>let a=1;</script>', 'html', 'svelte').map((o) => o.embeddedLanguageFormatting),
  ], [2, ['off', 'auto']]);
  t.eq('xml candidate keeps whitespace sensitivity ignore', pure.prettierOptionCandidates('<a/>', 'xml', 'xml').map((option) => option.xmlWhitespaceSensitivity), ['ignore']);
  t.eq('properties/ini use a wide printWidth', [
    pure.prettierOptionCandidates('A=1\n', 'properties', 'dot-properties').map((o) => o.printWidth),
    pure.prettierOptionCandidates('a=1\n', 'ini', 'ini').map((o) => o.printWidth),
  ], [[1_000_000], [1_000_000]]);

  const rustSpans = pure.rawSpans('fn main(){let s=r#"a b"#;/* c */}\n', 'rust');
  t.eq('rust rawSpans capture raw strings and block comments', rustSpans.map((span) => span.kind), ['literal', 'comment']);
  const jsSpans = pure.rawSpans("const s = 'a' + \"b\"; // note\n", 'clike');
  t.eq('clike rawSpans capture string literals and line comments', jsSpans.map((span) => span.kind), ['literal', 'literal', 'comment']);
}
