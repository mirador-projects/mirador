// PLG-09 pure-function matrix: family contract, content-preservation gate,
// equivalence rules, trailing-comma analysis and Prettier option candidates.
// Kept in a `_` helper so tests/integration/plugins/format.mjs stays under the
// 1500-line test-file budget. Every assertion runs against the real bundled TS
// modules, never against source-string switches.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../../support/harness.mjs';

const CONTRACT = JSON.parse(readFileSync(join(REPO, 'web/src/contracts/format-families.json'), 'utf8'));
const FAMILIES = [...CONTRACT.families].sort();
const BUILD_SOURCE = readFileSync(join(REPO, 'web/build.mjs'), 'utf8');

function throws(body) {
  try {
    body();
    return false;
  } catch {
    return true;
  }
}

// Family contract: 22 families, no generic fallback, and the gate never
// infers a family on its own.
export function assertContentFamilyMatrix(t, pure) {
  t.eq('format family list is exported by the real module', Array.isArray(pure.FORMAT_FAMILIES), true);
  t.eq('format family list matches the shared contract', [...pure.FORMAT_FAMILIES].sort(), FAMILIES);
  t.eq('22 families are registered', pure.FORMAT_FAMILIES.length, 22);
  t.eq('indentation-sensitive families match the shared contract', [...pure.INDENTATION_SENSITIVE_FAMILIES], CONTRACT.indentationSensitive);
  t.eq('only python is indentation sensitive', pure.FORMAT_FAMILIES.filter((family) => pure.isIndentationSensitive(family)), ['python']);
  t.eq('equivalence rule table covers all 22 families', Object.keys(pure.EQUIVALENCE_RULES).sort(), FAMILIES);
  for (const family of pure.FORMAT_FAMILIES) {
    t.eq(`isFormatFamily accepts ${family}`, pure.isFormatFamily(family), true);
  }
  const unknown = ['generic', 'babel', 'py', 'rs', 'javascript', 'unknown', '', 'c', 'python3'];
  for (const family of unknown) {
    t.eq(`isFormatFamily rejects ${family || '(empty)'}`, pure.isFormatFamily(family), false);
    t.eq(`unknown family ${family || '(empty)'} is rejected by the gate`, pure.preservesContent('x', 'x', family), false);
    t.eq(`unknown family ${family || '(empty)'} throws in canonicalContent`, throws(() => pure.canonicalContent('x', family)), true);
    t.eq(`unknown family ${family || '(empty)'} throws in rawSpans`, throws(() => pure.rawSpans('x', family)), true);
    t.eq(`unknown family ${family || '(empty)'} throws in prettierOptionCandidates`, throws(() => pure.prettierOptionCandidates('x', family, 'babel')), true);
  }
}

// Accepted candidates: whitespace/layout changes plus declared family
// equivalences only (currently JS/TS trailing commas).
const ACCEPTED = [
  ['clike', 'whitespace reflow', 'const x = 1\n', 'const   x  =  1\n'],
  ['clike', 'leading blank line', 'const x = 1\n', '\nconst x = 1\n'],
  ['clike', 'JS trailing comma before ]', 'const a = [1, 2];\n', 'const a = [1, 2,];\n'],
  ['clike', 'TS trailing comma before )', 'f(a, b)', 'f(a, b,)'],
  ['java', 'layout change', 'class A{void f(){int x=1;}}\n', 'class A {\n  void f() {\n    int x = 1;\n  }\n}\n'],
  ['json', 'layout change', '{"a":1}', '{\n  "a": 1\n}'],
  ['json5', 'layout change', '{a: 1}', '{ a: 1 }'],
  ['jsonc', 'layout change', '{"a": 1}', '{\n  "a": 1\n}'],
  ['css', 'layout change', '.a{color:red}', '.a {\n  color: red\n}'],
  ['scss', 'layout change', '.a{color:red}', '.a {\n  color: red\n}'],
  ['less', 'layout change', '.a{color:red}', '.a {\n  color: red\n}'],
  ['html', 'layout change', '<div><p>hi</p></div>', '<div>\n  <p>hi</p>\n</div>'],
  ['xml', 'layout change', '<r><a x="1"/></r>', '<r>\n  <a x="1"/>\n</r>'],
  ['yaml', 'inline whitespace', 'a: 1\n', 'a:   1\n'],
  ['yaml', 'comment kept while layout changes', 'a: 1 # note\n', 'a:   1   # note\n'],
  ['properties', 'separator whitespace', 'A=1\n', 'A = 1\n'],
  ['ini', 'layout change', 'root=true\n[*]\nindent_size=2\n', 'root = true\n[*]\nindent_size = 2\n'],
  ['markdown', 'heading whitespace', '# T\n\ntext\n', '#  T\n\ntext\n'],
  ['graphql', 'layout change', 'query { a }', 'query {\n  a\n}'],
  ['shell', 'indentation change', '#!/bin/sh\necho hi\n', '#!/bin/sh\n  echo hi\n'],
  ['rust', 'layout change', 'fn main(){let x=1;}\n', 'fn main() {\n    let x = 1;\n}\n'],
  ['rust', 'raw string kept verbatim', 'fn main(){let s=r#"a  b"#;}\n', 'fn main() {\n    let s = r#"a  b"#;\n}\n'],
  ['rust', 'nested block comment kept verbatim', 'fn main(){/* a /* b */ c */let x=1;}\n', 'fn main() {\n    /* a /* b */ c */\n    let x = 1;\n}\n'],
  ['go', 'layout change', 'package main\nfunc main(){x:=1;_=x}\n', 'package main\n\nfunc main() {\n\tx := 1;\n\t_ = x\n}\n'],
  ['go', 'raw string kept verbatim', 'package main\nfunc main(){s:=`raw  a\n b`;_=s}\n', 'package main\n\nfunc main() {\n\ts := `raw  a\n b`;\n\t_ = s\n}\n'],
  ['python', 'intra-line and trailing whitespace', 'def f():\n    x = 1\n    return x\n', 'def f():   \n    x  =  1  \n    return x\n'],
  ['python', 'CRLF to LF', 'def f():\r\n    return 1\r\n', 'def f():\n    return 1\n'],
  ['python', 'comment and triple-quoted string kept verbatim', 'def f():\n    s = """a  b\n  c"""\n    #  note\n    return s\n', 'def f():\n    s  =  """a  b\n  c"""\n    #  note\n    return s\n'],
  ['c-family', 'C layout change', 'int main(){return 0;}\n', 'int main() {\n    return 0;\n}\n'],
  ['c-family', 'C# verbatim string kept verbatim', 'class A{static string S=@"a""b  c";}\n', 'class A {\n    static string S = @"a""b  c";\n}\n'],
  ['c-family', 'C++ raw string kept verbatim', 'int main(){auto s=R"x(a  b)x";}\n', 'int main() {\n    auto s = R"x(a  b)x";\n}\n'],
  ['lua', 'layout change', 'local x=1\n', 'local x = 1\n'],
  ['lua', 'long comment and long string kept verbatim', 'local s=[[a  b]]\n--[[ note ]]\nreturn s\n', 'local s = [[a  b]]\n--[[ note ]]\nreturn s\n'],
  ['toml', 'layout change', 'a=1\n', 'a = 1\n'],
  ['toml', 'multiline and literal strings kept verbatim', 's = """a  b\nc"""\nlit = \'x  y\'\n# note\n', 's  =  """a  b\nc"""\nlit  =  \'x  y\'\n# note\n'],
];

// Forbidden mutations: token, literal, comment, raw-fragment and Python
// indentation/line-structure changes are all rejected.
const REJECTED = [
  ['clike', 'adds semicolon', 'const x = 1\n', 'const x = 1;\n'],
  ['clike', 'changes quotes', 'const s = "hi";\n', "const s = 'hi';\n"],
  ['clike', 'adds non-trailing comma', 'const a = [1, 2];\n', 'const a = [1, , 2];\n'],
  ['clike', 'adds parentheses', 'const y = a + b;\n', 'const y = (a + b);\n'],
  ['clike', 'reflows comment', '// hello world\nconst x = 1;\n', '// hello\n// world\nconst x = 1;\n'],
  ['clike', 'changes literal', 'const n = 1.0;\n', 'const n = 1;\n'],
  ['clike', 'reorders tokens', 'const a = 1;\nconst b = 2;\n', 'const b = 2;\nconst a = 1;\n'],
  ['java', 'literal change', 'class A { void f() { System.out.println("hi"); } }', 'class A { void f() { System.out.println("bye"); } }'],
  ['json', 'trailing comma', '{"a":1}', '{"a":1,}'],
  ['json', 'string change', '{"a":"x"}', '{"a":"y"}'],
  ['json5', 'value change', '{a: 1}', '{a: 2}'],
  ['jsonc', 'comment edit', '{"a": 1 /* old */}', '{"a": 1 /* new */}'],
  ['css', 'comment reflow', '/* a b */ .x{}', '/* a\nb */ .x{}'],
  ['scss', 'color change', '.a { color: red; }', '.a { color: blue; }'],
  ['less', 'string change', '.a { content: "x"; }', '.a { content: "y"; }'],
  ['html', 'quote change', '<div class="a">x</div>', "<div class='a'>x</div>"],
  ['html', 'text change', '<div>hi</div>', '<div>bye</div>'],
  ['xml', 'attribute change', '<r x="1"/>', '<r x="2"/>'],
  ['yaml', 'comment edit', '# hello world\na: 1\n', '# hello\na: 1\n'],
  ['yaml', 'scalar change', 'a: 1\n', 'a: 2\n'],
  ['properties', 'comment edit', '# old\nA=1\n', '# new\nA=1\n'],
  ['properties', 'value change', 'A=1\n', 'A=2\n'],
  ['ini', 'comment edit', '# old\nroot=true\n', '# new\nroot=true\n'],
  ['markdown', 'fenced code edit', '```js\nfunction demo(){return 1}\n```\n', '```js\nfunction demo() { return 1 }\n```\n'],
  ['markdown', 'prose change', '# Title\n\ntext\n', '# Title\n\nother\n'],
  ['graphql', 'field change', 'query { a }', 'query { b }'],
  ['graphql', 'comment edit', '# old\nquery { a }\n', '# new\nquery { a }\n'],
  ['shell', 'comment edit', '# old\necho hi\n', '# new\necho hi\n'],
  ['shell', 'command change', 'echo hi\n', 'echo bye\n'],
  ['rust', 'raw string content edit', 'fn main(){let s=r#"a  b"#;}\n', 'fn main(){let s=r#"a b"#;}\n'],
  ['rust', 'nested block comment edit', 'fn main(){/* a /* b */ c */}\n', 'fn main(){/* a /* b */ d */}\n'],
  ['rust', 'char literal change', "fn f(){let c='a';}\n", "fn f(){let c='b';}\n"],
  ['rust', 'lifetime token change', "fn f<'a>(x: &'a str) {}\n", "fn f<'b>(x: &'b str) {}\n"],
  ['go', 'raw string content edit', 'package main\nfunc main(){s:=`a  b`;_=s}\n', 'package main\nfunc main(){s:=`a b`;_=s}\n'],
  ['go', 'string literal change', 'package main\nfunc main(){s:="a b";_=s}\n', 'package main\nfunc main(){s:="a c";_=s}\n'],
  ['python', 'removes indentation (dedent)', 'def f():\n    if True:\n        return 1\n    return 2\n', 'def f():\nif True:\nreturn 1\nreturn 2\n'],
  ['python', 'changes indentation width', 'def f():\n    return 1\n', 'def f():\n     return 1\n'],
  ['python', 'merges lines', 'def f():\n    return 1\n', 'def f(): return 1\n'],
  ['python', 'inserts a blank line', 'def f():\n    return 1\n', 'def f():\n\n    return 1\n'],
  ['python', 'triple-quoted string edit', 's = """a  b"""\n', 's = """a b"""\n'],
  ['python', 'raw string edit', 's = r"a  b"\n', 's = r"a b"\n'],
  ['python', 'comment edit', '# old\nx = 1\n', '# new\nx = 1\n'],
  ['c-family', 'C char literal change', "int main(){char c='a';}\n", "int main(){char c='b';}\n"],
  ['c-family', 'C++ raw string edit', 'int main(){auto s=R"x(a  b)x";}\n', 'int main(){auto s=R"x(a b)x";}\n'],
  ['c-family', 'C# verbatim string edit', 'class A{static string S=@"a""b  c";}\n', 'class A{static string S=@"a""b c";}\n'],
  ['c-family', 'C# comment edit', '// old\nclass A{}\n', '// new\nclass A{}\n'],
  ['lua', 'long comment edit', '--[=[ old ]=]\nlocal x = 1\n', '--[=[ new ]=]\nlocal x = 1\n'],
  ['lua', 'long string edit', 'local s = [[a  b]]\n', 'local s = [[a b]]\n'],
  ['lua', 'short string edit', 'local s = "a"\n', 'local s = "b"\n'],
  ['toml', 'multiline string edit', 's = """a  b\nc"""\n', 's = """a b\nc"""\n'],
  ['toml', 'literal string edit', "lit = 'x  y'\n", "lit = 'x y'\n"],
  ['toml', 'comment edit', '# old\na = 1\n', '# new\na = 1\n'],
  ['toml', 'date change', 'd = 1979-05-27\n', 'd = 1979-05-28\n'],
];

export function assertContentGateMatrix(t, pure) {
  for (const [family, label, source, candidate] of ACCEPTED) {
    t.eq(`${family}: accepts ${label}`, pure.preservesContent(source, candidate, family), true);
  }
  for (const [family, label, source, candidate] of REJECTED) {
    t.eq(`${family}: rejects ${label}`, pure.preservesContent(source, candidate, family), false);
  }
  t.eq('identical source passes', pure.preservesContent('const x = 1\n', 'const x = 1\n', 'clike'), true);
  t.eq('single trailing newline difference passes', pure.preservesContent('const x = 1\n', 'const x = 1', 'clike'), true);
  t.eq('python single trailing newline difference passes', pure.preservesContent('def f():\n    return 1\n', 'def f():\n    return 1', 'python'), true);
  t.eq('python extra trailing blank line is rejected', pure.preservesContent('def f():\n    return 1\n', 'def f():\n    return 1\n\n', 'python'), false);
  t.eq('python indentation change is not hidden by trailing-newline normalization', pure.preservesContent('def f():\n    return 1\n', 'def f():\n  return 1\n', 'python'), false);
  t.eq('accepted matrix covers all 22 families', [...new Set(ACCEPTED.map(([family]) => family))].sort(), FAMILIES);
  t.eq('rejected matrix covers all 22 families', [...new Set(REJECTED.map(([family]) => family))].sort(), FAMILIES);
  t.eq('accepted and rejected matrices cover the new families', ['rust', 'go', 'python', 'c-family', 'lua', 'toml'].every((family) => ACCEPTED.some(([entry]) => entry === family) && REJECTED.some(([entry]) => entry === family)), true);
}

// Prettier option candidates and trailing-comma/equivalence policy for every
// family. These are executed against the real TS modules so a new family that
// is not handled (or loses its option defaults) fails as behaviour.
const FAMILY_POLICY = [
  { family: 'clike', parser: 'babel', sample: 'const a = 1\n', candidates: 5 },
  { family: 'java', parser: 'java', sample: 'class A { void f() {} }\n', candidates: 1 },
  { family: 'json', parser: 'json', sample: '{"a": 1}\n', candidates: 1 },
  { family: 'json5', parser: 'json5', sample: '{a: 1}\n', candidates: 1 },
  { family: 'jsonc', parser: 'jsonc', sample: '{"a": 1}\n', candidates: 1 },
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
  { family: 'rust', parser: 'rust', sample: 'fn main() {}\n', candidates: 1 },
  { family: 'go', parser: 'go', sample: 'package main\n\nfunc main() {}\n', candidates: 1 },
  { family: 'python', parser: 'python', sample: 'def f():\n    return 1\n', candidates: 1 },
  { family: 'c-family', parser: 'c', sample: 'int main() { return 0; }\n', candidates: 1 },
  { family: 'lua', parser: 'lua', sample: 'local x = 1\n', candidates: 1 },
  { family: 'toml', parser: 'toml', sample: 'a = 1\n', candidates: 1 },
];

export function assertFormatPolicyMatrix(t, pure) {
  for (const { family, parser, sample, candidates, printWidth = 100 } of FAMILY_POLICY) {
    const options = pure.prettierOptionCandidates(sample, family, parser);
    t.eq(`${family}: prettierOptionCandidates handles the family`, [Array.isArray(options), options.length, options.every((option) => option && typeof option === 'object')], [true, candidates, true]);
    const first = options[0] || {};
    t.eq(`${family}: first candidate keeps the base formatting policy`, [first.printWidth, first.tabWidth, first.useTabs, first.endOfLine, first.embeddedLanguageFormatting], [printWidth, 2, false, 'lf', 'off']);
  }
  t.eq('format policy matrix covers all 22 families', FAMILY_POLICY.map((entry) => entry.family).sort(), FAMILIES);
  t.eq('clike first candidate keeps quoteProps preserve', pure.prettierOptionCandidates('const a = 1\n', 'clike', 'babel')[0].quoteProps, 'preserve');
  t.eq('svelte html candidate adds an embedded-formatting fallback', [
    pure.prettierOptionCandidates('<script>let a=1;</script>', 'html', 'svelte').length,
    pure.prettierOptionCandidates('<script>let a=1;</script>', 'html', 'svelte')[2].embeddedLanguageFormatting,
  ], [3, 'auto']);
  t.eq('xml candidates keep whitespace sensitivity ignore→strict', pure.prettierOptionCandidates('<a/>', 'xml', 'xml').map((option) => option.xmlWhitespaceSensitivity), ['ignore', 'strict']);
  t.eq('singleQuotePreferred follows literal quotes', [
    pure.singleQuotePreferred(".a { content: 'x'; }\n", 'css'),
    pure.singleQuotePreferred('.a { content: "x"; }\n', 'css'),
  ], [true, false]);

  // JS style inference and option ordering.
  const style = pure.detectJsStyle("const x = 'a'\n");
  t.eq('detected JS style', [style.semi, style.singleQuote, style.trailingComma, style.arrowParens, style.jsxSingleQuote], [false, true, 'none', 'always', true]);
  const jsOptions = pure.prettierOptionCandidates("const x = 'a'\n", 'clike', 'babel');
  t.eq('clike offers five style candidates', jsOptions.length, 5);
  t.eq('first candidate keeps original semi/quote style', [jsOptions[0].semi, jsOptions[0].singleQuote, jsOptions[0].trailingComma], [false, true, 'none']);
  t.eq('second candidate flips semicolons only', [jsOptions[1].semi, jsOptions[1].singleQuote, jsOptions[1].trailingComma], [true, true, 'none']);
  t.eq('third candidate flips quotes only', [jsOptions[2].singleQuote, jsOptions[2].jsxSingleQuote, jsOptions[2].trailingComma], [false, false, 'none']);
  t.eq('fourth candidate tries es5 trailing commas with base options', [jsOptions[3].semi, jsOptions[3].singleQuote, jsOptions[3].trailingComma], [false, true, 'es5']);
  t.eq('fifth candidate tries all trailing commas with base options', [jsOptions[4].semi, jsOptions[4].singleQuote, jsOptions[4].trailingComma], [false, true, 'all']);
  t.eq('es5 source orders trailing comma candidates es5→all→none', pure.prettierOptionCandidates('const a = [1, 2,];\n', 'clike', 'babel').map((o) => o.trailingComma), ['es5', 'es5', 'es5', 'all', 'none']);
  t.eq('all source orders trailing comma candidates all→es5→none', pure.prettierOptionCandidates('f(a,);\n', 'clike', 'babel').map((o) => o.trailingComma), ['all', 'all', 'all', 'es5', 'none']);
  t.eq('web/build.mjs mixed trailing comma style is es5', pure.detectJsStyle(BUILD_SOURCE).trailingComma, 'es5');
  t.eq('web/build.mjs first candidate keeps its es5 trailing commas', pure.prettierOptionCandidates(BUILD_SOURCE, 'clike', 'babel')[0].trailingComma, 'es5');

  // Shared JS/TS trailing-comma analysis + per-family equivalence rules.
  const trailingStyles = [
    ['array/object context is es5', 'const a = [1, 2, ];\nconst o = { k: 1, };\n', 'es5'],
    ['call/param context is all', 'f(a, b, );\nfunction g(x, y, ) {}\n', 'all'],
    ['no trailing comma is none', 'const a = [1, 2];\nf(a, b);\n', 'none'],
    ['call context wins over array/object', 'const a = [1, 2,];\nf(a,);\n', 'all'],
  ];
  for (const [label, text, expected] of trailingStyles) {
    t.eq(`trailing comma style: ${label}`, pure.trailingCommaStyle(text), expected);
  }
  for (const [trailing, expected] of [['none', ['none', 'es5', 'all']], ['es5', ['es5', 'all', 'none']], ['all', ['all', 'es5', 'none']]]) {
    t.eq(`trailing comma candidates from ${trailing}`, pure.trailingCommaCandidates(trailing), expected);
  }
  const tailArray = 'const a = [1, 2, ];';
  const tailCall = 'f(a, b, )';
  const nonTail = 'const a = [1, , 2];';
  t.eq('isTrailingCommaAt recognizes trailing commas before ] and )', [pure.isTrailingCommaAt(tailArray, tailArray.lastIndexOf(',')), pure.isTrailingCommaAt(tailCall, tailCall.lastIndexOf(','))], [true, true]);
  t.eq('isTrailingCommaAt rejects non-trailing commas and non-comma positions', [pure.isTrailingCommaAt(nonTail, nonTail.indexOf(',')), pure.isTrailingCommaAt(tailArray, 0)], [false, false]);
  const rawCommas = 'const s = "a,}";\n// b,)\nconst r = /c,]/;\nconst t = `d,}`;\nconst x = 1;\n';
  t.eq('trailing comma analysis ignores commas in strings/comments/regex/templates', pure.detectJsStyle(rawCommas).trailingComma, 'none');
  t.eq('clike equivalence rule ids', pure.equivalenceRuleIds('clike'), ['js-trailing-comma']);
  t.eq('only clike declares formatting equivalence rules', Object.entries(pure.EQUIVALENCE_RULES).filter(([, rules]) => rules.length > 0).map(([family]) => family), ['clike']);
  for (const family of FAMILIES.filter((entry) => entry !== 'clike')) {
    t.eq(`${family} has no formatting equivalence rules`, pure.equivalenceRuleIds(family), []);
  }
  const trailingSource = 'const a = [1, 2, ];\n';
  const jsonTrailing = '{"a": 1,}';
  t.eq('clike equivalence allows a JS trailing comma', pure.isFormattingEquivalent('clike', trailingSource, trailingSource.lastIndexOf(',')), true);
  t.eq('clike equivalence rejects a non-trailing comma', pure.isFormattingEquivalent('clike', nonTail, nonTail.indexOf(',')), false);
  t.eq('clike equivalence rejects non-comma tokens', pure.isFormattingEquivalent('clike', trailingSource, 0), false);
  t.eq('json equivalence rejects a trailing comma', pure.isFormattingEquivalent('json', jsonTrailing, jsonTrailing.indexOf(',')), false);
  t.eq('canonicalContent applies JS trailing commas through the rule table', pure.canonicalContent('const a = [1, 2,];\n', 'clike'), pure.canonicalContent('const a = [1, 2];\n', 'clike'));
  t.eq('canonicalContent keeps JSON trailing commas distinct', pure.canonicalContent('{"a":1,}', 'json') === pure.canonicalContent('{"a":1}', 'json'), false);
  const rustSpans = pure.rawSpans('fn main(){let s=r#"a b"#;/* c */}\n', 'rust');
  t.eq('rust rawSpans capture raw strings and block comments', rustSpans.map((span) => span.kind), ['literal', 'comment']);
}
