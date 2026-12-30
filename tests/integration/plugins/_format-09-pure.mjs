// PLG-09 pure-function matrix: contentFamily maps parser tokens to lexical
// families. Kept in a `_` helper so tests/integration/plugins/format.mjs stays
// under the 1500-line test-file budget.

const FAMILY_CASES = [
  ['babel', 'clike'], ['js', 'clike'], ['mjs', 'clike'], ['cjs', 'clike'], ['jsx', 'clike'],
  ['typescript', 'clike'], ['ts', 'clike'], ['tsx', 'clike'], ['TSX', 'clike'],
  ['java', 'java'], ['json', 'json'], ['json5', 'json5'], ['jsonc', 'jsonc'],
  ['css', 'css'], ['scss', 'scss'], ['less', 'less'],
  ['html', 'html'], ['htm', 'html'], ['xhtml', 'html'], ['xht', 'html'], ['vue', 'html'], ['svelte', 'html'],
  ['xml', 'xml'], ['xsd', 'xml'], ['xsl', 'xml'], ['xslt', 'xml'], ['dtd', 'xml'],
  ['yaml', 'yaml'], ['yml', 'yaml'], ['YAML', 'yaml'],
  ['dot-properties', 'properties'], ['properties', 'properties'], ['env', 'properties'], ['toml', 'properties'],
  ['ini', 'ini'], ['cfg', 'ini'], ['conf', 'ini'], ['editorconfig', 'ini'],
  ['markdown', 'markdown'], ['md', 'markdown'], ['mdx', 'markdown'],
  ['graphql', 'graphql'], ['gql', 'graphql'],
  ['sh', 'shell'], ['bash', 'shell'], ['zsh', 'shell'], ['fish', 'shell'], ['ksh', 'shell'], ['shell', 'shell'],
  ['unknown-tool', 'generic'], ['rs', 'generic'], ['plaintext', 'generic'],
];

export function assertContentFamilyMatrix(t, pure) {
  // Executed behavior (not just source literals): all 17 families, case
  // normalization and the generic fallback are pinned against the real module.
  t.eq('contentFamily is exported by the real content gate module', typeof pure.contentFamily, 'function');
  for (const [token, family] of FAMILY_CASES) {
    t.eq(`contentFamily(${token}) maps to ${family}`, pure.contentFamily(token), family);
  }
  t.eq('contentFamily matrix covers all 17 format families', [...new Set(FAMILY_CASES.map(([, family]) => family))].sort(), [
    'clike', 'css', 'generic', 'graphql', 'html', 'ini', 'java', 'json', 'json5', 'jsonc',
    'less', 'markdown', 'properties', 'scss', 'shell', 'xml', 'yaml',
  ]);
  t.eq('contentFamily inference feeds the gate end to end', [
    pure.preservesContent('a: 1\n', 'a:   1\n', 'yml'),
    pure.preservesContent('{"a":1}', '{"a":1,}', 'jsonc'),
  ], [true, false]);
}

// Conservative layout and Prettier option candidates are part of the public
// policy for every FormatFamily. These are executed against the real TS modules
// so a new family that is not handled (or loses its candidate defaults) fails
// as behaviour instead of relying on source-string switch checks.
const FAMILY_POLICY = [
  { family: 'clike', parser: 'babel', sample: 'const a = 1\n', candidates: 5 },
  { family: 'java', parser: 'java', sample: 'class A { void f() {} }\n', candidates: 1 },
  { family: 'json', parser: 'json', sample: '{"a": 1}\n', candidates: 1 },
  { family: 'json5', parser: 'json5', sample: '{a: 1}\n', candidates: 1 },
  { family: 'jsonc', parser: 'jsonc', sample: '{"a": 1}\n', candidates: 1 },
  { family: 'generic', parser: 'generic', sample: 'some text\n', candidates: 1 },
  { family: 'css', parser: 'css', sample: '.a { color: red; }\n', candidates: 2 },
  { family: 'scss', parser: 'scss', sample: '.a { color: red; }\n', candidates: 2 },
  { family: 'less', parser: 'less', sample: '.a { color: red; }\n', candidates: 2 },
  { family: 'html', parser: 'html', sample: '<div><p>hi</p></div>\n', candidates: 2 },
  { family: 'xml', parser: 'xml', sample: '<r><a x="1"/></r>\n', candidates: 2 },
  { family: 'yaml', parser: 'yaml', sample: 'a: 1\nb:\n  - x\n', candidates: 2 },
  { family: 'properties', parser: 'properties', sample: 'A=1\n', candidates: 1, printWidth: 1_000_000 },
  { family: 'ini', parser: 'ini', sample: 'root=true\n[*]\nindent_size=2\n', candidates: 1, printWidth: 1_000_000 },
  { family: 'markdown', parser: 'markdown', sample: '# T\n\ntext\n', candidates: 1 },
  { family: 'graphql', parser: 'graphql', sample: 'query { a }\n', candidates: 1 },
  { family: 'shell', parser: 'shell', sample: '#!/bin/sh\necho hi\n', candidates: 1 },
];

export function assertFormatPolicyMatrix(t, pure) {
  for (const { family, parser, sample, candidates, printWidth = 100 } of FAMILY_POLICY) {
    const formatted = pure.conservativeFormat(sample, parser);
    t.eq(`${family}: conservativeFormat returns a string that preserves content`, [typeof formatted, pure.preservesContent(sample, formatted, parser)], ['string', true]);
    t.eq(`${family}: conservativeFormat is idempotent`, pure.conservativeFormat(formatted, parser), formatted);
    const options = pure.prettierOptionCandidates(sample, parser);
    t.eq(`${family}: prettierOptionCandidates handles the family`, [Array.isArray(options), options.length, options.every((option) => option && typeof option === 'object')], [true, candidates, true]);
    const first = options[0] || {};
    t.eq(`${family}: first candidate keeps the base formatting policy`, [first.printWidth, first.tabWidth, first.useTabs, first.endOfLine, first.embeddedLanguageFormatting], [printWidth, 2, false, 'lf', 'off']);
  }
  t.eq('format policy matrix covers all 17 families', FAMILY_POLICY.map((entry) => entry.family).sort(), [
    'clike', 'css', 'generic', 'graphql', 'html', 'ini', 'java', 'json', 'json5', 'jsonc',
    'less', 'markdown', 'properties', 'scss', 'shell', 'xml', 'yaml',
  ]);
  t.eq('clike first candidate keeps quoteProps preserve', pure.prettierOptionCandidates('const a = 1\n', 'babel')[0].quoteProps, 'preserve');
  t.eq('svelte html candidate adds an embedded-formatting fallback', [
    pure.prettierOptionCandidates('<script>let a=1;</script>', 'svelte').length,
    pure.prettierOptionCandidates('<script>let a=1;</script>', 'svelte')[2].embeddedLanguageFormatting,
  ], [3, 'auto']);
  t.eq('xml candidates keep whitespace sensitivity ignore→strict', pure.prettierOptionCandidates('<a/>', 'xml').map((option) => option.xmlWhitespaceSensitivity), ['ignore', 'strict']);
}
