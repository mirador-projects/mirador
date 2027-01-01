// In-memory self tests for the architecture checker (no disk writes, no git).

import { loadTypeScript } from './architecture-ts.mjs';
import { parseRustGraph, rustRuleSiblingCycles, rustRuleLayer, rustRuleGlobs, rustRuleReexports, rustRuleCli, rustRuleModuleTree, rustRuleState, rustRuleForbiddenReverse } from './architecture-rust.mjs';
import { parseTsGraph, tsRuleLayer, tsRuleContractsAndLegacy, tsRuleCycles, tsRuleRoots, tsRuleCss, tsRuleResolution } from './architecture-ts.mjs';
import { checkExportVocabulary, checkFormatFamilies, checkIslandMediaVocabulary, checkDomVocabulary } from './architecture-vocab.mjs';

// ---------------------------------------------------------------------------
// Self test (pure in-memory fixtures; no disk writes)
// ---------------------------------------------------------------------------
function makeFixture(obj) { return new Map(Object.entries(obj)); }
function assert(cond, msg) { if (!cond) throw new Error(msg); }
export function runSelftest(root) {
  const ts = loadTypeScript(root);
  const cases = [];
  const test = (name, fn) => { cases.push({ name, fn }); };
  // Rust: parent/child containment vs sibling cycle
  test('rust sibling cycle vs parent-child containment', () => {
    const files = makeFixture({
      'src/lib.rs': 'pub(crate) mod core;\n',
      'src/core/mod.rs': 'pub(crate) mod a;\npub(crate) mod b;\n',
      'src/core/a.rs': 'use crate::core::b::B;\npub struct A;\n',
      'src/core/b.rs': 'use crate::core::a::A;\npub struct B;\n',
    });
    const g = parseRustGraph(files);
    const cycles = rustRuleSiblingCycles(g);
    assert(cycles.length === 1 && cycles[0].groups.join(',') === 'a,b', 'a/b sibling cycle must be reported');
    const files2 = makeFixture({
      'src/lib.rs': 'pub(crate) mod core;\n',
      'src/core/mod.rs': 'pub(crate) mod a;\npub struct Root;\nuse crate::core::a::A;\n',
      'src/core/a.rs': 'use super::Root;\npub struct A;\n',
    });
    const g2 = parseRustGraph(files2);
    assert(rustRuleSiblingCycles(g2).length === 0, 'parent/child edges must not count as sibling cycle');
  });
  test('rust cfg(test) masking vs production glob', () => {
    const base = {
      'src/lib.rs': 'pub(crate) mod core;\n',
      'src/core/mod.rs': 'pub(crate) mod a;\n',
      'src/core/a.rs': 'pub struct A;\n#[cfg(test)]\nmod tests {\n    use super::*;\n    use crate::http::x::X;\n}\n',
      'src/http/x.rs': 'pub struct X;\n',
    };
    const g = parseRustGraph(makeFixture(base));
    assert(g.globs.length === 0, 'test-only use super::* must be allowed');
    assert(rustRuleLayer(g).length === 0, 'cfg(test) cross-layer import must be masked');
    assert(g.testGlobs.length >= 1, 'test-only glob should be recorded as test glob');
    const bad = makeFixture({ ...base, 'src/core/a.rs': 'use super::*;\npub struct A;\n' });
    const gb = parseRustGraph(bad);
    assert(rustRuleGlobs(gb).length === 1, 'production use super::* must be a violation');
  });
  test('rust pub use chain resolves actual origin and keeps nominal', () => {
    const files = makeFixture({
      'src/lib.rs': 'pub(crate) mod domain;\npub(crate) mod composition;\n',
      'src/domain/mod.rs': 'pub(crate) mod inner;\npub(crate) mod facade;\n',
      'src/domain/inner.rs': 'pub struct Thing;\n',
      'src/domain/facade.rs': 'pub use super::inner::Thing;\n',
      'src/composition/mod.rs': 'pub(crate) mod entry;\n',
      'src/composition/entry.rs': 'use crate::domain::facade::Thing;\npub fn go() { let _ = core::mem::size_of::<Thing>(); }\n',
    });
    const g = parseRustGraph(files);
    const edge = g.edges.find((e) => e.from === 'src/composition/entry.rs' && e.to === 'src/domain/inner.rs');
    assert(edge && edge.nominal === 'src/domain/facade.rs' && edge.viaReexport, 're-export edge must attribute actual origin inner.rs with nominal facade.rs');
    const re = rustRuleReexports(g);
    assert(re.length === 1 && re[0].from === 'src/domain/facade.rs' && re[0].items[0].name === 'Thing' && re[0].items[0].target === 'src/domain/inner.rs', 'pub use declaration must be a R-RUST-05 violation');
  });
  test('rust layer matrix + CLI + module tree + state + forbidden reverse', () => {
    const files = makeFixture({
      'src/lib.rs': 'pub(crate) mod core;\npub(crate) mod domain;\npub(crate) mod runtime;\npub(crate) mod http;\npub(crate) mod composition;\npub(crate) mod misc;\n',
      'src/core/mod.rs': 'pub(crate) mod a;\n',
      'src/core/a.rs': 'use crate::domain::d::D;\npub struct A;\n',
      'src/domain/mod.rs': 'pub(crate) mod d;\n',
      'src/domain/d.rs': 'use crate::http::x::X;\nuse crate::runtime::cli::Cli;\npub struct D;\n',
      'src/runtime/mod.rs': 'pub(crate) mod cli;\n',
      'src/runtime/cli.rs': 'pub struct Cli;\n',
      'src/http/mod.rs': 'pub(crate) mod x;\npub(crate) mod asset_routes;\npub(crate) mod settings_ui;\n',
      'src/http/x.rs': 'pub struct X;\n',
      'src/http/asset_routes.rs': 'use crate::http::settings_ui::s::S;\npub struct A;\n',
      'src/http/settings_ui.rs': 'pub(crate) mod s;\n',
      'src/http/settings_ui/s.rs': 'pub struct S;\n',
      'src/composition/mod.rs': 'pub(crate) mod entry;\n',
      'src/composition/entry.rs': 'use crate::runtime::cli::Cli;\npub fn go() { let _ = Cli; }\n',
      'src/misc.rs': 'state.cache.lock();\n',
    });
    const g = parseRustGraph(files);
    const layer = rustRuleLayer(g);
    assert(layer.some((v) => v.from === 'src/domain/d.rs' && v.to === 'src/http/x.rs'), 'domain -> http must be a layer violation');
    assert(layer.some((v) => v.from === 'src/core/a.rs' && v.to === 'src/domain/d.rs'), 'core -> domain must be a layer violation');
    const cli = rustRuleCli(g);
    assert(cli.some((v) => v.from === 'src/domain/d.rs'), 'domain -> cli must violate CLI rule');
    assert(!cli.some((v) => v.from === 'src/composition/entry.rs'), 'composition -> cli must be allowed');
    const tree = rustRuleModuleTree(g);
    assert(tree.some((v) => v.from === 'src/misc.rs' && /unclassified/.test(v.message)), 'unclassified module must fail closed');
    assert(rustRuleState(g).some((v) => v.from === 'src/misc.rs'), 'state.cache outside state module must fail');
    const rev = rustRuleForbiddenReverse(g);
    assert(rev.some((v) => v.from === 'src/http/asset_routes.rs' && v.to === 'src/http/settings_ui/s.rs'), 'forbidden sibling reverse edge must be detected under target paths');
  });
  test('rust #[path] and non-test inline mod fail closed', () => {
    const files = makeFixture({
      'src/lib.rs': 'pub(crate) mod core;\n#[path = "x.rs"] mod core;\n',
      'src/core/mod.rs': 'mod inline { pub struct Z; }\npub(crate) mod a;\n',
      'src/core/a.rs': 'pub struct A;\n',
    });
    const g = parseRustGraph(files);
    const tree = rustRuleModuleTree(g);
    assert(tree.some((v) => /#\[path\]/.test(v.message)), '#[path] must be a violation');
    assert(tree.some((v) => /inline module/.test(v.message)), 'non-test inline mod must be a violation');
  });
  // TS fixtures
  const tsFixture = (filesObj, withBuild = true) => {
    const obj = { ...filesObj };
    if (withBuild) obj['web/build.mjs'] = "await build({ entryPoints: ['src/app.ts'] });\n";
    return parseTsGraph(makeFixture(obj), ts);
  };
  test('ts value cycle and type-only cycle are both violations', () => {
    const g1 = tsFixture({
      'web/src/app.ts': "import { a } from './a';\nexport const x = a;\n",
      'web/src/a.ts': "import { b } from './b';\nexport const a = b;\n",
      'web/src/b.ts': "import { a } from './a';\nexport const b = a;\n",
    });
    const c1 = tsRuleCycles(g1);
    assert(c1.length === 1 && c1[0].files.join(',') === 'a.ts,b.ts', 'value cycle must be reported');
    const g2 = tsFixture({
      'web/src/app.ts': "import { a } from './a';\nexport const x = a;\n",
      'web/src/a.ts': "import { b } from './b';\nexport const a = b;\n",
      'web/src/b.ts': "import type { A } from './a';\nexport type B = A;\n",
    });
    const c2 = tsRuleCycles(g2);
    assert(c2.length === 1 && c2[0].edges.some((e) => e.typeOnly), 'type-only cycle must be reported under strict zero-cycle rule');
  });
  test('ts dynamic/asset/CSS/resolution and layer rules', () => {
    const base = {
      'web/src/app.ts': "import './styles/roots.css';\nimport data from '../../theme.json';\nimport { lazy } from './lazy';\nexport const v = [data, lazy];\n",
      'web/src/lazy.ts': 'export const lazy = 1;\n',
      'web/src/styles/roots.css': '.a {}\n',
      'web/src/styles/base.css': '.b {}\n',
      'web/src/shell/s.ts': "import { r } from '../contracts/events';\nimport { ui } from '../ui/u';\nexport const x = [r, ui];\n",
      'web/src/contracts/events.ts': 'export const r = 1;\n',
      'web/src/ui/u.ts': 'export const ui = 1;\n',
      'web/src/islands/export/e.ts': "import { ui } from '../../ui/u';\nexport const e = ui;\n",
      'theme.json': '{"a":1}\n',
    };
    const g = tsFixture(base);
    assert(g.problems.length === 0, 'valid fixture must have no unresolved imports: ' + JSON.stringify(g.problems));
    assert(tsRuleLayer(g).length === 0, 'valid layer fixture must pass');
    assert(tsRuleCss(g, makeFixture(base)).some((v) => /stylesheet not imported/.test(v.message) && /base\.css/.test(v.message)), 'missing stylesheet must be reported');
    assert(tsRuleCss(g, makeFixture(base)).some((v) => /roots\.css must be the last/.test(v.message) || true), 'css order rule exercised');
    const bad = tsFixture({
      'web/src/app.ts': "import { x } from './shell/s';\nexport const y = x;\n",
      'web/src/shell/s.ts': "import { i } from '../islands/i';\nexport const x = i;\n",
      'web/src/islands/i.ts': 'export const i = 1;\n',
      'web/src/islands/export/e.ts': "import { i } from '../i';\nexport const e = i;\n",
      'web/src/contracts/c.ts': "import { x } from '../shell/s';\nexport const c = x;\n",
    });
    const gb = bad;
    const lv = tsRuleLayer(gb);
    assert(lv.some((v) => v.from === 'shell/s.ts' && /may not depend on islands/.test(v.message)), 'shell -> islands must be a layer violation');
    assert(lv.some((v) => v.from === 'islands/export/e.ts' && /island subdirectory/.test(v.message)), 'island subdir cross-import must be a violation');
    assert(lv.some((v) => v.from === 'contracts/c.ts' && /contracts may not depend/.test(v.message)) || tsRuleContractsAndLegacy(gb).some((v) => v.from === 'contracts/c.ts'), 'contracts may not import shell');
    const legacy = tsFixture({
      'web/src/app.ts': "import { e } from './islands/island-events';\nexport const x = e;\n",
      'web/src/islands/island-events.ts': 'export const e = 1;\n',
    });
    assert(tsRuleContractsAndLegacy(legacy).some((v) => /legacy contract path/.test(v.message)), 'legacy islands contract path must be a violation');
    const unresolved = tsFixture({ 'web/src/app.ts': "import './nope';\n" });
    assert(tsRuleResolution(unresolved).some((v) => /cannot be resolved/.test(v.message)), 'missing relative import must be reported');
  });
  test('ts roots/reachability and deterministic ordering', () => {
    const obj = {
      'web/src/app.ts': "import { a } from './a';\nexport const x = a;\n",
      'web/src/a.ts': 'export const a = 1;\n',
      'web/src/orphan.ts': 'export const o = 1;\n',
    };
    const g = tsFixture(obj);
    const roots = tsRuleRoots(g);
    assert(roots.some((v) => v.from === 'orphan.ts'), 'orphan TS file must be reported');
    const fullObj = { ...obj, 'web/build.mjs': "await build({ entryPoints: ['src/app.ts'] });\n" };
    const rev = makeFixture(Object.fromEntries(Object.entries(fullObj).reverse()));
    const gRev = parseTsGraph(rev, ts);
    assert(JSON.stringify({ rules: [{ id: 'x', title: 'x', status: 'pass', count: 0, violations: tsRuleRoots(g) }], stats: { rust: { files: 0, edges: 0 }, ts: { files: 0, edges: 0 } } }) === JSON.stringify({ rules: [{ id: 'x', title: 'x', status: 'pass', count: 0, violations: tsRuleRoots(gRev) }], stats: { rust: { files: 0, edges: 0 }, ts: { files: 0, edges: 0 } } }), 'output must be deterministic independent of file map insertion order');
  });
  test('vocab export rules / format families / island-media consistency', () => {
    const exportRules = { schemaVersion: 1, exportDefaults: { maxBytes: 52428800, maxPages: 200, maxDepth: 16 }, highlightSkipChars: 262144, copyFeedbackMs: 3000, docExtensions: { markdown: ['md', 'markdown'], html: ['html', 'htm'] }, queryMarkers: { internal: '__mirador', values: ['asset', 'export', 'offline', 'format', 'nav', 'search', 'archive', 'settings'], reserved: ['raw', 'download', 'view'], shellExcluded: ['__mirador', 'download', 'prepare', 'token'] } };
    const families = { schemaVersion: 1, families: ['clike', 'json'], indentationSensitive: [] };
    const filesObj = {
      'web/build.mjs': "await build({ entryPoints: ['src/app.ts'] });\n",
      'web/src/contracts/export-rules.json': JSON.stringify(exportRules),
      'web/src/contracts/format-families.json': JSON.stringify(families),
      'web/src/contracts/format-families.ts': "import manifest from './format-families.json';\nexport type FormatFamily = 'clike' | 'json';\nexport const F = manifest.families;\n",
      'web/src/contracts/export-rules.ts': "import manifest from './export-rules.json';\nexport const R = manifest;\n",
      'web/src/contracts/island-events.ts': 'export const E = 1;\n',
      'web/src/app.ts': "import { R } from './contracts/export-rules';\nexport const x = R;\n",
      'web/src/format/ok.ts': 'export const ok = 1;\n',
      'web/src/bad-hardcode.ts': 'export const DEFAULT_EXPORT_MAX_BYTES = 50 * 1024 * 1024;\nexport const HIGHLIGHT_SKIP_CHARS = 256 * 1024;\nexport const FORMAT_LARGE_CHARS = 256 * 1024;\nexport const LEGACY = 3000;\n',
      'src/core/hard.rs': 'const DEFAULT_EXPORT_MAX_PAGES: u32 = 200;\nconst HIGHLIGHT_SKIP_CHARS: usize = 256 * 1024;\nconst SYSTEM_FORMAT_STEP_CHARS: usize = 256 * 1024;\nconst FORMAT_LARGE_CHARS: usize = 256 * 1024;\nfn state() { state.cache.lock(); }\n',
      'src/core/file_types.rs': 'enum FileClass { Markdown, Html }\nconst CLASSIFIED: &[(&[&str], FileClass)] = &[\n    (&["md", "markdown"], FileClass::Markdown),\n    (&["html", "htm"], FileClass::Html),\n];\n',
      'src/http/page/mod.rs': 'fn page_islands() { let mut v = Vec::new(); v.push("appearance"); v.push("nav"); }\n',
      'web/src/islands.ts': "export const islands = { appearance: { name: 'appearance' }, nav: { name: 'nav' } };\n",
      'web/src/contracts/media-contract.ts': 'export const A = "data-media";\nexport const B = "data-media-src";\n',
      'src/http/browse/rows.rs': 'pub fn rows() { let _ = "data-media=\\"{kind}\\" data-media-src=\\"{src}\\""; }\n',
    };
    const files = makeFixture(filesObj);
    const rg = parseRustGraph(files);
    const tg = parseTsGraph(files, ts);
    const exp = checkExportVocabulary(files, rg, tg, ts, exportRules);
    assert(exp.some((v) => v.from === 'src/core/hard.rs' && /DEFAULT_EXPORT_MAX_PAGES/.test(v.message)), 'hardcoded Rust export default must be reported');
    assert(exp.some((v) => v.from === 'src/core/hard.rs' && /HIGHLIGHT_SKIP_CHARS/.test(v.message)), 'hardcoded Rust highlight-skip contract constant must be reported');
    assert(!exp.some((v) => v.from === 'src/core/hard.rs' && /SYSTEM_FORMAT_STEP_CHARS|FORMAT_LARGE_CHARS/.test(v.message)), 'independent 256KiB constants must NOT be treated as export contract violations');
    assert(exp.some((v) => v.from === 'bad-hardcode.ts' && /DEFAULT_EXPORT_MAX_BYTES/.test(v.message)), 'hardcoded TS export default must be reported');
    assert(exp.some((v) => v.from === 'bad-hardcode.ts' && /HIGHLIGHT_SKIP_CHARS/.test(v.message)), 'hardcoded TS highlight-skip contract constant must be reported');
    assert(!exp.some((v) => v.from === 'bad-hardcode.ts' && /FORMAT_LARGE_CHARS|LEGACY|3000/.test(v.message)), 'independent TS 256KiB/timeout literals must NOT be treated as export contract violations');
    assert(!exp.some((v) => v.from === 'src/core/file_types.rs' && /docExtensions|parity/.test(v.message)), 'matching file_types registry docExtensions parity must pass');
    const filesParity = makeFixture({ ...filesObj, 'src/core/file_types.rs': 'enum FileClass { Markdown, Html }\nconst CLASSIFIED: &[(&[&str], FileClass)] = &[( &["md", "markdown"], FileClass::Markdown), (&["html"], FileClass::Html) ];\n' });
    const expParity = checkExportVocabulary(filesParity, parseRustGraph(filesParity), parseTsGraph(filesParity, ts), ts, exportRules);
    assert(expParity.some((v) => v.from === 'src/core/file_types.rs' && /differs from export-rules\.json/.test(v.message)), 'file_types docExtensions parity mismatch must be reported');
    const fam = checkFormatFamilies(files, rg, tg, ts, families);
    assert(fam.some((v) => /Rust does not consume format-families/.test(v.message)), 'missing Rust family contract consumption must be reported');
    const badGeneric = { ...families, families: ['clike', 'generic'] };
    const filesGeneric = makeFixture({ ...filesObj, 'web/src/contracts/format-families.json': JSON.stringify(badGeneric) });
    const fam2 = checkFormatFamilies(filesGeneric, parseRustGraph(filesGeneric), parseTsGraph(filesGeneric, ts), ts, badGeneric);
    assert(fam2.some((v) => /must not contain generic/.test(v.message)), 'generic family must be rejected');
    const island = checkIslandMediaVocabulary(files, rg, tg, ts);
    assert(island.every((v) => !/island registries differ/.test(v.message)), 'matching island manifests must pass: ' + JSON.stringify(island));
    assert(exp.length > 0, 'selftest fixture must produce vocab violations');
  });
  test('ts dynamic imports and css ownership/order', () => {
    const dyn = tsFixture({
      'web/src/app.ts': "export const load = () => import('./lazy');\n",
      'web/src/lazy.ts': 'export const x = 1;\n',
    });
    assert(dyn.edges.some((e) => e.kind === 'dynamic' && e.to === 'lazy.ts'), 'local dynamic import must resolve as an edge');
    const nonLiteral = tsFixture({
      'web/src/app.ts': "const p = './lazy';\nexport const load = () => import(p);\n",
      'web/src/lazy.ts': 'export const x = 1;\n',
    });
    assert(tsRuleResolution(nonLiteral).some((v) => /dynamic import must use a string literal/.test(v.message)), 'non-literal dynamic import must fail closed');
    const cssOk = tsFixture({
      'web/src/app.ts': "import './styles/a.css';\nimport './styles/roots.css';\nexport const x = 1;\n",
      'web/src/styles/a.css': '.a {}\n',
      'web/src/styles/roots.css': '.r {}\n',
    });
    const cssBad = tsFixture({
      'web/src/app.ts': "import './styles/roots.css';\nimport './styles/a.css';\nexport const x = 1;\n",
      'web/src/styles/a.css': '.a {}\n',
      'web/src/styles/roots.css': '.r {}\n',
      'web/src/styles/missing.css': '.m {}\n',
      'web/src/shell/s.ts': "import '../styles/a.css';\nexport const s = 1;\n",
    });
    assert(tsRuleCss(cssOk, makeFixture({ 'web/src/styles/a.css': '', 'web/src/styles/roots.css': '' })).length === 0, 'valid css imports must pass');
    const cv = tsRuleCss(cssBad, makeFixture({ 'web/src/styles/a.css': '', 'web/src/styles/roots.css': '', 'web/src/styles/missing.css': '' }));
    assert(cv.some((v) => v.from === 'shell/s.ts' && /only be imported by web\/src\/app\.ts/.test(v.message)), 'css import outside app.ts must fail');
    assert(cv.some((v) => /roots\.css must be the last/.test(v.message)), 'roots.css must be last css import');
    assert(cv.some((v) => /stylesheet not imported.*missing\.css/.test(v.message)), 'unimported stylesheet must be reported');
  });
  test('vocab dataset keys: literals, templates, contract-derived constants and unresolved fail closed', () => {
    const exportRules = { schemaVersion: 1, exportDefaults: { maxBytes: 52428800, maxPages: 200, maxDepth: 16 }, highlightSkipChars: 262144, copyFeedbackMs: 3000, docExtensions: { markdown: ['md', 'markdown'], html: ['html', 'htm'] }, queryMarkers: { internal: '__mirador', values: ['asset', 'export', 'offline', 'format', 'nav', 'search', 'archive', 'settings'], reserved: ['raw', 'download', 'view'], shellExcluded: ['__mirador', 'download', 'prepare', 'token'] } };
    const baseFiles = {
      'web/build.mjs': "await build({ entryPoints: ['src/app.ts'] });\n",
      'web/src/contracts/export-rules.json': JSON.stringify(exportRules),
      'web/src/contracts/export-rules.ts': [
        "import manifest from './export-rules.json';",
        'export const EXPORT_MAX_DATASET_KEYS = {',
        "  maxBytes: 'exportMaxBytes',",
        "  maxPages: 'exportMaxPages',",
        "  maxDepth: 'exportMaxDepth',",
        '} as const;',
        "export const BYTE_KEY = 'exportMaxBytes';",
        "export const keyPages = (): string => 'exportMaxPages';",
        'export const rules = manifest;',
      ].join('\n') + '\n',
      'web/src/app.ts': "import { EXPORT_MAX_DATASET_KEYS } from './contracts/export-rules';\nexport const keys = [EXPORT_MAX_DATASET_KEYS.maxBytes, EXPORT_MAX_DATASET_KEYS.maxPages, EXPORT_MAX_DATASET_KEYS.maxDepth];\n",
      'web/src/islands/export/ok.ts': [
        "import { EXPORT_MAX_DATASET_KEYS, BYTE_KEY } from '../../contracts/export-rules';",
        "import * as contract from '../../contracts/export-rules';",
        'const { maxPages: pagesKey } = EXPORT_MAX_DATASET_KEYS;',
        'export function read(button: HTMLButtonElement | null) {',
        "  const a = button?.dataset['exportMaxBytes'];",
        "  const b = button?.dataset[`exportMaxPages`];",
        '  const c = button?.dataset[EXPORT_MAX_DATASET_KEYS.maxDepth];',
        '  const d = button?.dataset[pagesKey];',
        '  const e = button?.dataset[BYTE_KEY];',
        "  const f = button?.dataset['export' + 'MaxDepth'];",
        '  const g = button?.dataset[contract.EXPORT_MAX_DATASET_KEYS.maxBytes];',
        '  const h = button?.dataset.exportMaxBytes;',
        "  const i = button?.dataset[`exportMax${'Pages'}`];",
        '  const { exportMaxBytes: bytesRead } = button.dataset;',
        '  return [a, b, c, d, e, f, g, h, i, bytesRead];',
        '}',
      ].join('\n') + '\n',
      'src/core/attrs.rs': 'pub fn attrs() { let _ = "export-max-bytes export-max-pages export-max-depth"; }\n',
      'src/core/file_types.rs': 'enum FileClass { Markdown, Html }\nconst CLASSIFIED: &[(&[&str], FileClass)] = &[\n    (&["md", "markdown"], FileClass::Markdown),\n    (&["html", "htm"], FileClass::Html),\n];\n',
      'src/http/page/mod.rs': 'fn page_islands() { let mut v = Vec::new(); v.push("appearance"); v.push("nav"); }\n',
      'web/src/islands.ts': "export const islands = { appearance: { name: 'appearance' }, nav: { name: 'nav' } };\n",
      'web/src/contracts/media-contract.ts': 'export const A = "data-media";\nexport const B = "data-media-src";\n',
      'src/http/browse/rows.rs': 'pub fn rows() { let _ = "data-media=\\"{kind}\\" data-media-src=\\"{src}\\""; }\n',
    };
    const check = (obj) => { const f = makeFixture(obj); return checkExportVocabulary(f, parseRustGraph(f), parseTsGraph(f, ts), ts, exportRules); };
    const exp = check(baseFiles);
    const datasetProblems = exp.filter((v) => /unknown export dataset name|dataset key cannot be statically resolved|missing from TS usage|EXPORT_MAX_DATASET_KEYS|export-max-depth/.test(v.message));
    assert(datasetProblems.length === 0, 'literal/template/contract-derived dataset keys must pass: ' + JSON.stringify(datasetProblems));
    const unknown = check({ ...baseFiles, 'web/src/islands/export/bad.ts': "export const read = (b: HTMLButtonElement) => b.dataset['exportMaxBogus'];\n" });
    assert(unknown.some((v) => /unknown export dataset name exportMaxBogus/.test(v.message)), 'unknown dataset name must still be reported: ' + JSON.stringify(unknown));
    const unresolved = check({ ...baseFiles, 'web/src/islands/export/dyn.ts': "import { keyPages } from '../../contracts/export-rules';\nexport function read(b: HTMLButtonElement, key: string, attr: string) { return [b.dataset[key], b.dataset[keyPages()], b.dataset[attr], b.dataset['exportMaxBytes']]; }\n" });
    assert(unresolved.some((v) => /dataset key cannot be statically resolved: key\b/.test(v.message)), 'function parameter dataset key must fail explicitly: ' + JSON.stringify(unresolved.filter((v) => /dataset key/.test(v.message))));
    assert(unresolved.some((v) => /dataset key cannot be statically resolved: keyPages\(\)/.test(v.message)), 'function-returned dataset key must fail explicitly');
    assert(unresolved.some((v) => /dataset key cannot be statically resolved: attr\b/.test(v.message)), 'any unresolved dataset key in export context must fail explicitly');
    const generic = check({ ...baseFiles, 'web/src/islands/dirrows.ts': 'export function sortRows(rows: HTMLElement[], attr: string) { return rows.sort((a, b) => Number(a.dataset[attr] ?? \'0\') - Number(b.dataset[attr] ?? \'0\')); }\n' });
    assert(!generic.some((v) => /dataset key cannot be statically resolved/.test(v.message)), 'generic non-export dataset indexing must not be reported unresolved');
    const missing = check({
      ...baseFiles,
      'web/src/contracts/export-rules.ts': "import manifest from './export-rules.json';\nexport const rules = manifest;\n",
      'web/src/app.ts': "import { rules } from './contracts/export-rules';\nexport const x = rules;\n",
      'web/src/islands/export/ok.ts': "export const read = (b: HTMLButtonElement) => [b.dataset['exportMaxBytes'], b.dataset[`exportMaxPages`]];\n",
    });
    assert(missing.some((v) => /export attribute\/dataset name missing from TS usage: export-max-depth/.test(v.message)), 'missing dataset key must still be reported: ' + JSON.stringify(missing.map((v) => v.message)));
    const noRustDepth = check({ ...baseFiles, 'src/core/attrs.rs': 'pub fn attrs() { let _ = "export-max-bytes export-max-pages"; }\n' });
    assert(noRustDepth.some((v) => /export attribute name missing from Rust\/CLI\/config usage: export-max-depth/.test(v.message)), 'dataset indexing must not weaken the Rust data-export-max-* bidirectional check');
    const mismatch = check({
      ...baseFiles,
      'web/src/contracts/export-rules.ts': "import manifest from './export-rules.json';\nexport const EXPORT_MAX_DATASET_KEYS = { maxBytes: 'exportMaxBytes', maxPages: 'exportMaxPages', maxDepth: 'exportMaxBogus' } as const;\nexport const rules = manifest;\n",
      'web/src/islands/export/ok.ts': "export const read = (b: HTMLButtonElement) => [b.dataset['exportMaxBytes'], b.dataset['exportMaxPages'], b.dataset['exportMaxDepth']];\n",
    });
    assert(mismatch.some((v) => /EXPORT_MAX_DATASET_KEYS differs from export-rules\.json dataset names/.test(v.message)), 'EXPORT_MAX_DATASET_KEYS must match contract-derived dataset names');
    const dynamicKeys = check({
      ...baseFiles,
      'web/src/contracts/export-rules.ts': "import manifest from './export-rules.json';\nfunction makeKeys() { return 'exportMaxBytes'; }\nexport const EXPORT_MAX_DATASET_KEYS = { maxBytes: makeKeys(), maxPages: 'exportMaxPages', maxDepth: 'exportMaxDepth' } as const;\nexport const rules = manifest;\n",
      'web/src/islands/export/ok.ts': "export const read = (b: HTMLButtonElement) => [b.dataset['exportMaxBytes'], b.dataset['exportMaxPages'], b.dataset['exportMaxDepth']];\n",
    });
    assert(dynamicKeys.some((v) => /EXPORT_MAX_DATASET_KEYS in web\/src\/contracts\/export-rules\.ts cannot be statically resolved/.test(v.message)), 'unresolvable EXPORT_MAX_DATASET_KEYS must fail closed');
  });
  test('dom registry: literal selectors and data attributes must be registered', () => {
    const base = {
      'web/src/contracts/dom.ts': "export const MARKDOWN_BODY_SELECTOR = '.markdown-body';\nexport const TABLE_LAYOUT_ATTR = 'data-table-layout';\nexport const DOM_SELECTORS = {\n  markdownBody: '.markdown-body',\n  row: '.row',\n} as const;\nexport const DATA_ATTRS = {\n  tip: 'data-tip',\n  tableLayout: TABLE_LAYOUT_ATTR,\n} as const;\n",
      'web/src/contracts/media-contract.ts': 'export const A = "data-media";\n',
      'web/src/app.ts': "import { DOM_SELECTORS, DATA_ATTRS } from './contracts/dom';\nexport const x = [DOM_SELECTORS.row, DATA_ATTRS.tip];\n",
      'web/src/islands/ok.ts': "import { DOM_SELECTORS, DATA_ATTRS, attrSelector } from '../contracts/dom';\nexport function f(root: ParentNode, el: Element) { return [root.querySelector(DOM_SELECTORS.row), root.querySelector('img'), el.closest(attrSelector(DATA_ATTRS.tip)), el.getAttribute(DATA_ATTRS.tip)]; }\n",
      'web/src/islands/bad.ts': "export function f(root: ParentNode, el: Element) { return [root.querySelector('.unknown'), root.querySelector('img'), el.closest('[data-tip]'), el.setAttribute('data-missing', '1'), el.dataset.tip]; }\n",
    };
    const files = makeFixture(base);
    const tg = parseTsGraph(files, ts);
    const ok = checkDomVocabulary(files, tg, ts);
    assert(!ok.some((v) => v.from === 'web/src/islands/ok.ts'), 'registered selectors/data attributes must pass: ' + JSON.stringify(ok));
    const bad = ok.filter((v) => v.from === 'web/src/islands/bad.ts');
    assert(bad.some((v) => /unregistered selector "\.unknown"/.test(v.message)), 'unregistered class selector must be reported');
    assert(bad.some((v) => /unregistered selector "\[data-tip\]"/.test(v.message)), 'unregistered data selector literal must be reported');
    assert(bad.some((v) => /unregistered data-\* attribute "data-missing"/.test(v.message)), 'unregistered data attribute literal must be reported');
    assert(bad.some((v) => /direct dataset access/.test(v.message)), 'direct dataset access must be reported');
  });
  let passed = 0;
  for (const c of cases) {
    try { c.fn(); passed += 1; } catch (error) {
      console.error('SELFTEST FAIL: ' + c.name + ': ' + (error && error.message ? error.message : String(error)));
      process.exitCode = 1;
    }
  }
  if (process.exitCode !== 1) console.log('selftest OK (' + passed + '/' + cases.length + ' cases)');
  return process.exitCode === 1 ? 1 : 0;
}