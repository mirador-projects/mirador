#!/usr/bin/env node
// Enforce the browser CSS baseline: Chromium 111.
//
// ≤111 syntax (color-mix/@container/:has/dvh/overflow: clip/...) is allowed
// directly. Features newer than 111 must be gated or omitted so 111 kernels
// never silently drop a whole declaration/rule.
//
// Usage: node tests/check-css-baseline.mjs

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const BASELINE = 111;
const STYLE_DIRS = ['web/src/styles', 'assets'];

// Minimum Chromium version for each syntax. Later entries need a newer engine
// than BASELINE, so their presence is a bug unless explicitly gated. Keep the
// version in the message so raising the baseline is a matter of deleting a line.
const FORBIDDEN = [
  { needle: /light-dark\(/g, min: 123, label: 'light-dark()' },
  { needle: /text-wrap\s*:/g, min: 114, label: 'text-wrap' },
  { needle: /\bsubgrid\b/g, min: 117, label: 'subgrid' },
  { needle: /@starting-style\b/g, min: 117, label: '@starting-style' },
  { needle: /@scope\b/g, min: 118, label: '@scope' },
  { needle: /^\s*&/gm, min: 120, label: 'CSS nesting' },
  { needle: /\bfield-sizing\s*:/g, min: 123, label: 'field-sizing' },
  { needle: /\binterpolate-size\s*:/g, min: 129, label: 'interpolate-size' },
  { needle: /@view-transition\b/g, min: 126, label: '@view-transition' },
  { needle: /\bposition-anchor\s*:|\banchor-name\s*:/g, min: 125, label: 'CSS anchor positioning' },
];

function styleFiles() {
  const files = [];
  for (const dir of STYLE_DIRS) {
    for (const name of readdirSync(join(ROOT, dir))) {
      if (name.endsWith('.css')) files.push(join(ROOT, dir, name));
    }
  }
  return files.sort();
}

// Blank out comments while preserving line numbers.
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '));
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

// Each stylesheet is parsed on its own before esbuild concatenates the bundle.
// A split that leaves an unclosed selector at the end of one file and its
// declarations at the top of the next emits a naked declaration block that the
// browser drops wholesale (see #232). Reject unbalanced braces and top-level
// declarations; at depth 0 only at-statements may end with `;`.
function structureProblems(text) {
  const problems = [];
  const openLines = [];
  let depth = 0;
  let line = 1;
  let segmentStart = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n') line += 1;
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) openLines.push(line);
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth < 0) {
        problems.push({ line, message: 'unbalanced closing brace (rule split across stylesheets?)' });
        depth = 0;
      } else if (depth === 0) {
        openLines.pop();
        segmentStart = i + 1;
      }
    } else if (ch === ';' && depth === 0) {
      const snippet = text.slice(segmentStart, i);
      const preamble = snippet.trim();
      if (preamble && !preamble.startsWith('@')) {
        const first = snippet.search(/\S/);
        problems.push({
          line: lineAt(text, segmentStart + first),
          message: `top-level declaration without a selector (rule split across stylesheets?): ${preamble.slice(0, 60)}`,
        });
      }
      segmentStart = i + 1;
    }
  }
  if (quote) {
    problems.push({ line, message: 'unterminated string literal' });
  }
  if (depth !== 0) {
    problems.push({
      line: openLines.at(-1) ?? line,
      message: `unbalanced braces: ${depth} unclosed block(s) (rule split across stylesheets?)`,
    });
  }
  if (text.slice(segmentStart).trim()) {
    problems.push({
      line: lineAt(text, segmentStart),
      message: 'dangling top-level content without a rule block',
    });
  }
  return problems;
}

const violations = [];
for (const file of styleFiles()) {
  const raw = readFileSync(file, 'utf8');
  const text = stripComments(raw);
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  for (const problem of structureProblems(text)) {
    violations.push({ file: rel, line: problem.line, message: problem.message });
  }
  for (const rule of FORBIDDEN) {
    rule.needle.lastIndex = 0;
    let match;
    while ((match = rule.needle.exec(text))) {
      violations.push({
        file: rel,
        line: lineAt(text, match.index),
        message: `${rule.label} needs Chromium ${rule.min}+ (baseline ${BASELINE}): ${match[0].trim()}`,
      });
    }
  }
}

// The two dark palettes are written out twice (system preference and manual
// toggle). They must stay token-for-token identical or one path silently drifts.
// Styles are split across web/src/styles/*.css; the palette checks need the
// whole bundle text in the same cascade order the app imports it.
const styleOrder = [...readFileSync(join(ROOT, 'web/src/app.ts'), 'utf8')
  .matchAll(/import '\.\/styles\/([\w-]+)\.css';/g)]
  .map((match) => join(ROOT, 'web/src/styles', `${match[1]}.css`));
const appCss = styleOrder.map((file) => readFileSync(file, 'utf8')).join('\n');

// content-visibility: auto without intrinsic sizing collapses skipped chunks
// to a zero-size placeholder. Chromium 111 supports the intrinsic longhands,
// but keep the @supports gate as a cheap vendor-kernel/older-engine fallback.
const appCssText = stripComments(appCss);
if (/content-visibility\s*:\s*auto/.test(appCssText)) {
  const gate =
    /@supports\s*\(contain-intrinsic-width:\s*none\)\s*and\s*\(contain-intrinsic-height:\s*1px\)/;
  if (!gate.test(appCssText)) {
    violations.push({
      file: 'web/src/styles',
      line: 1,
      message:
        'content-visibility: auto must be gated by @supports (contain-intrinsic-width: none) and (contain-intrinsic-height: 1px)',
    });
  }
}
// The palette manifest at the repo root is the single source for palette ids.
// The default palette's light tokens live in `:root` and its dark tokens in the
// unqualified dark blocks; every other palette has an explicit light block and
// two dark copies (system preference and manual toggle) that must stay
// token-for-token identical.
const manifest = JSON.parse(readFileSync(join(ROOT, 'theme.json'), 'utf8'));
const paletteIds = manifest.palettes.map((palette) => palette.id);
const defaultPalette = manifest.defaultPalette;
const explicitPalettes = paletteIds.filter((id) => id !== defaultPalette);

const declaredPalettes = [
  ...new Set([...appCss.matchAll(/\[data-palette="([\w-]+)"\]/g)].map((match) => match[1])),
].sort();
if (declaredPalettes.join(',') !== [...explicitPalettes].sort().join(',')) {
  violations.push({
    file: 'web/src/styles/app.css',
    line: 1,
    message: `data-palette blocks must match theme.json palettes other than default ${defaultPalette}: expected ${explicitPalettes.join(', ')}, got ${declaredPalettes.join(', ')}`,
  });
}

const swatches = [...appCss.matchAll(/\.palette-opt\[data-palette-opt="([\w-]+)"\]/g)].map(
  (match) => match[1],
);
if (
  swatches.length !== paletteIds.length ||
  [...swatches].sort().join(',') !== [...paletteIds].sort().join(',')
) {
  violations.push({
    file: 'web/src/styles/app.css',
    line: 1,
    message: `.palette-opt swatches must match theme.json palettes: expected ${paletteIds.join(', ')}, got ${swatches.join(', ')}`,
  });
}

const lightBlocks = new Map();
for (const id of explicitPalettes) {
  const match = appCss.match(
    new RegExp(`(?:^|\\n)html\\[data-palette="${id}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`),
  );
  if (!match) {
    violations.push({
      file: 'web/src/styles/app.css',
      line: 1,
      message: `${id} light palette block not found: expected html[data-palette="${id}"]`,
    });
  } else {
    lightBlocks.set(id, match[1]);
  }
}

const palettes = explicitPalettes.map((id) => ({
  label: id,
  system: new RegExp(
    `@media\\s*screen\\s*and\\s*\\(\\s*prefers-color-scheme:\\s*dark\\s*\\)\\s*\\{\\s*html:not\\(\\[data-theme="light"\\]\\)\\[data-palette="${id}"\\]\\s*\\{([\\s\\S]*?)\\}\\s*\\}`,
  ),
  manual: new RegExp(
    `@media\\s*screen\\s*\\{\\s*html\\[data-theme="dark"\\]\\[data-palette="${id}"\\]\\s*\\{([\\s\\S]*?)\\}\\s*\\}`,
  ),
}));

function tokens(block) {
  const map = new Map();
  for (const line of block.split('\n')) {
    const match = line.match(/^\s*(--[\w-]+)\s*:\s*(.+?);\s*$/);
    if (match) map.set(match[1], match[2].trim());
  }
  return map;
}

function capture(re) {
  const match = appCss.match(re);
  return match ? match[1] : null;
}

for (const palette of palettes) {
  const systemBlock = capture(palette.system);
  const manualBlock = capture(palette.manual);
  if (!systemBlock || !manualBlock) {
    violations.push({
      file: 'web/src/styles/app.css',
      line: 1,
      message: `${palette.label} dark palette blocks not found: expected @media screen (prefers-color-scheme:dark) { html:not([data-theme="light"]) } and html[data-theme="dark"]`,
    });
    continue;
  }
  const a = tokens(systemBlock);
  const b = tokens(manualBlock);
  for (const [name, value] of a) {
    if (!b.has(name)) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${palette.label} dark palettes out of sync: ${name} missing from [data-theme="dark"]` });
    } else if (b.get(name) !== value) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${palette.label} dark palettes out of sync: ${name} is ${value} vs ${b.get(name)}` });
    }
  }
  for (const name of b.keys()) {
    if (!a.has(name)) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${palette.label} dark palettes out of sync: ${name} only in [data-theme="dark"]` });
    }
  }
}

// The default palette has no explicit [data-palette] blocks: its light tokens
// live in `:root`, its dark tokens in the unqualified dark blocks. Both dark
// copies must match too, or system/manual dark silently drift apart.
const rootBlock = capture(/(?:^|\n):root\s*\{([\s\S]*?)\n\}/);
const defaultSystemBlock = capture(
  /@media\s*screen\s*and\s*\(\s*prefers-color-scheme:\s*dark\s*\)\s*\{\s*html:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\}\s*\}/,
);
const defaultManualBlock = capture(
  /@media\s*screen\s*\{\s*html\[data-theme="dark"\]\s*\{([\s\S]*?)\}\s*\}/,
);
if (!rootBlock) {
  violations.push({
    file: 'web/src/styles/app.css',
    line: 1,
    message: `default palette ${defaultPalette} light tokens not found: expected a top-level :root block`,
  });
}
if (!defaultSystemBlock || !defaultManualBlock) {
  violations.push({
    file: 'web/src/styles/app.css',
    line: 1,
    message: `default palette ${defaultPalette} dark blocks not found: expected the unqualified system and manual dark rules`,
  });
} else {
  const a = tokens(defaultSystemBlock);
  const b = tokens(defaultManualBlock);
  for (const [name, value] of a) {
    if (!b.has(name)) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${defaultPalette} default dark palettes out of sync: ${name} missing from [data-theme="dark"]` });
    } else if (b.get(name) !== value) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${defaultPalette} default dark palettes out of sync: ${name} is ${value} vs ${b.get(name)}` });
    }
  }
  for (const name of b.keys()) {
    if (!a.has(name)) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${defaultPalette} default dark palettes out of sync: ${name} only in [data-theme="dark"]` });
    }
  }
}

// Every palette block must carry the same role-token set as the default
// palette's `:root`; a missing token would silently fall back to :root's value.
const firstLight = [...lightBlocks.values()][0];
if (firstLight && rootBlock && defaultSystemBlock && defaultManualBlock) {
  const roleKeys = [...tokens(firstLight).keys()].sort();
  const rootTokens = tokens(rootBlock);
  const defaultDark = tokens(defaultSystemBlock);
  for (const key of roleKeys) {
    if (!rootTokens.has(key)) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `:root (default palette ${defaultPalette}) missing role token ${key}` });
    }
    if (!defaultDark.has(key)) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${defaultPalette} default dark block missing role token ${key}` });
    }
  }
  for (const [id, block] of lightBlocks) {
    const keys = [...tokens(block).keys()].sort();
    if (keys.join(',') !== roleKeys.join(',')) {
      violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${id} light palette block token set diverges from ${defaultPalette}'s :root role tokens` });
    }
  }
  for (const palette of palettes) {
    for (const [kind, block] of [
      ['system', capture(palette.system)],
      ['manual', capture(palette.manual)],
    ]) {
      if (!block) continue;
      const keys = [...tokens(block).keys()].sort();
      if (keys.join(',') !== roleKeys.join(',')) {
        violations.push({ file: 'web/src/styles/app.css', line: 1, message: `${palette.label} ${kind} dark palette block token set diverges from ${defaultPalette}'s :root role tokens` });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Cascade order and declaration ownership: strict, zero overrides, no budget.
// The 18 authored stylesheets are concatenated in one documented order:
// assets/markdown.css -> assets/highlight.css -> tokens.css -> ... -> roots.css.
// Online document head, offline package (src/domain/offline/plan.rs) and the
// single-file export (document.styleSheets order) all use that order. Every
// (context, selector, property) declaration is owned by exactly one stylesheet:
// no later declaration may override an earlier one. The only allowed duplicate
// is the documented vh->dvh compatibility fallback inside one stylesheet (UI-04).
// ---------------------------------------------------------------------------
const appRels = styleOrder.map((file) => relative(ROOT, file).replaceAll('\\', '/'));
const CANONICAL_APP_ORDER = [
  'tokens.css', 'base.css', 'shell.css', 'm3.css', 'm3-components.css', 'tables.css',
  'settings.css', 'format.css', 'media.css', 'archive.css', 'search.css', 'palettes-dark.css',
  'loading.css', 'skeleton.css', 'settings-help.css', 'roots.css',
];
if (
  appRels.join(',') !== CANONICAL_APP_ORDER.map((name) => 'web/src/styles/' + name).join(',')
) {
  violations.push({
    file: 'web/src/app.ts',
    line: 1,
    message:
      'stylesheet import order diverged from the documented cascade order: ' +
      appRels.join(' -> '),
  });
}
const cascadeOrder = ['assets/markdown.css', 'assets/highlight.css', ...appRels];
if (cascadeOrder.at(-1) !== 'web/src/styles/roots.css') {
  violations.push({
    file: 'web/src/app.ts',
    line: 1,
    message: 'roots.css must stay the last stylesheet in the cascade (got ' + cascadeOrder.at(-1) + ')',
  });
}

(function checkCascadeOrderSources() {
  const document = readFileSync(join(ROOT, 'src/http/document.rs'), 'utf8');
  const slots = ['href=\\"{markdown_css}\\"', '{style_links}', 'href=\\"{app_css}\\"'].map((needle) =>
    document.indexOf(needle),
  );
  if (slots.some((index) => index < 0) || !(slots[0] < slots[1] && slots[1] < slots[2])) {
    violations.push({
      file: 'src/http/document.rs',
      line: 1,
      message:
        'document head must link markdown.css -> style_links (highlight.css) -> app.css in cascade order',
    });
  }
  const offline = readFileSync(join(ROOT, 'src/domain/offline/plan.rs'), 'utf8');
  const start = offline.indexOf('let css = format!(');
  const end = offline.indexOf('page_entries.insert("_mirador/offline.css"');
  const region = start >= 0 && end > start ? offline.slice(start, end) : '';
  const parts = [
    'offline_fonts_css(',
    'MARKDOWN_CSS',
    'HIGHLIGHT_CSS',
    'strip_font_faces(APP_CSS)',
    'OFFLINE_EXTRA_CSS',
  ].map((needle) => region.indexOf(needle));
  let ascending = true;
  for (let index = 1; index < parts.length; index += 1) {
    if (parts[index - 1] < 0 || parts[index] < 0 || parts[index - 1] >= parts[index]) ascending = false;
  }
  if (!region || !ascending) {
    violations.push({
      file: 'src/domain/offline/plan.rs',
      line: 1,
      message:
        'offline CSS must concatenate markdown.css -> highlight.css -> app.css -> offline overrides in cascade order',
    });
  }
})();

function splitTopLevelSelectors(prelude) {
  const out = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < prelude.length; index += 1) {
    const ch = prelude[index];
    if (quote) {
      if (ch === '\\') { index += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      out.push(prelude.slice(start, index).trim());
      start = index + 1;
    }
  }
  out.push(prelude.slice(start).trim());
  return out.filter(Boolean);
}

function normalizeSelector(selector) {
  return selector.replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' ').trim();
}

function parseCascadeRules(source) {
  const text = stripComments(source);
  const rules = [];
  const length = text.length;
  let index = 0;
  const skipWhitespace = () => {
    while (index < length && /\s/.test(text[index])) index += 1;
  };
  const readPrelude = () => {
    const start = index;
    let paren = 0;
    let bracket = 0;
    let quote = '';
    while (index < length) {
      const ch = text[index];
      if (quote) {
        if (ch === '\\') { index += 2; continue; }
        if (ch === quote) quote = '';
        index += 1;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; index += 1; continue; }
      if (ch === '(') paren += 1;
      else if (ch === ')') paren -= 1;
      else if (ch === '[') bracket += 1;
      else if (ch === ']') bracket -= 1;
      else if (paren === 0 && bracket === 0 && (ch === '{' || ch === ';' || ch === '}')) break;
      index += 1;
    }
    return text.slice(start, index).trim();
  };
  const matchingBrace = (open) => {
    let depth = 0;
    let quote = '';
    for (let cursor = open; cursor < length; cursor += 1) {
      const ch = text[cursor];
      if (quote) {
        if (ch === '\\') { cursor += 1; continue; }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) return cursor;
      }
    }
    return length;
  };
  const parseDeclarations = (from, to) => {
    const decls = [];
    let cursor = from;
    while (cursor < to) {
      while (cursor < to && /[\s;]/.test(text[cursor])) cursor += 1;
      if (cursor >= to) break;
      const start = cursor;
      let paren = 0;
      let bracket = 0;
      let quote = '';
      let colon = -1;
      while (cursor < to) {
        const ch = text[cursor];
        if (quote) {
          if (ch === '\\') { cursor += 2; continue; }
          if (ch === quote) quote = '';
          cursor += 1;
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; cursor += 1; continue; }
        if (ch === '(') paren += 1;
        else if (ch === ')') paren -= 1;
        else if (ch === '[') bracket += 1;
        else if (ch === ']') bracket -= 1;
        if (paren === 0 && bracket === 0) {
          if (ch === ':' && colon === -1) colon = cursor;
          if (ch === ';') break;
        }
        cursor += 1;
      }
      if (colon > -1) {
        const prop = text.slice(start, colon).trim().toLowerCase();
        if (/^--[\w-]+$/.test(prop) || /^[a-z-]+$/.test(prop)) {
          let value = text.slice(colon + 1, cursor).trim();
          const important = /!important\s*$/.test(value);
          value = value.replace(/\s*!important\s*$/, '').trim();
          decls.push({ prop, value, important, line: lineAt(text, start) });
        }
      }
      if (text[cursor] === ';') cursor += 1;
      else if (cursor === start) cursor += 1;
    }
    return decls;
  };
  const LEAF_AT_RULES = new Set([
    'font-face', 'property', 'page', 'keyframes', '-webkit-keyframes', 'counter-style',
    'font-feature-values', 'font-palette-values',
  ]);
  const walk = (context, endChar) => {
    while (index < length) {
      skipWhitespace();
      if (index >= length) break;
      if (endChar && text[index] === '}') { index += 1; break; }
      if (text[index] === '@') {
        const prelude = readPrelude();
        if (text[index] === ';') { index += 1; continue; }
        if (text[index] !== '{') { index += 1; continue; }
        const close = matchingBrace(index);
        const nameMatch = prelude.match(/^@([\w-]+)/);
        const name = nameMatch ? nameMatch[1].toLowerCase() : '';
        if (LEAF_AT_RULES.has(name)) { index = close + 1; continue; }
        index += 1;
        walk([...context, prelude.replace(/\s+/g, ' ')], '}');
        continue;
      }
      const prelude = readPrelude();
      if (text[index] !== '{') { index += 1; continue; }
      const close = matchingBrace(index);
      const decls = parseDeclarations(index + 1, close);
      if (decls.length) {
        for (const selector of splitTopLevelSelectors(prelude)) {
          rules.push({
            context: context.join('|'),
            selector: normalizeSelector(selector),
            decls,
            line: lineAt(text, index),
          });
        }
      }
      index = close + 1;
    }
  };
  walk([], '');
  return rules;
}

let fallbackPairs = 0;
(function checkDeclarationOwnership() {
  const groups = new Map();
  const order = 0;
  for (const file of cascadeOrder) {
    for (const rule of parseCascadeRules(readFileSync(join(ROOT, file), 'utf8'))) {
      for (const decl of rule.decls) {
        const key = rule.context + '||' + rule.selector + '||' + decl.prop;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({
          file,
          selector: rule.selector,
          prop: decl.prop,
          value: decl.value,
          important: decl.important,
          line: decl.line,
        });
      }
    }
  }
  let overrides = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let winner = null;
    for (const item of list) {
      if (winner && winner.important && !item.important) continue;
      winner = item;
    }
    for (const item of list) {
      if (item === winner) continue;
      const fallback =
        item.file === winner.file &&
        !winner.important &&
        /dvh/.test(winner.value) &&
        winner.value.replace(/dvh/g, 'vh').trim() === item.value.trim();
      if (fallback) {
        fallbackPairs += 1;
        continue;
      }
      overrides += 1;
      violations.push({
        file: item.file,
        line: item.line,
        message:
          'overridden declaration (declaration ownership): ' + item.selector + ' { ' + item.prop +
          ': ' + item.value + ' } is overridden by ' + winner.file + ':' + winner.line,
      });
    }
  }
  if (overrides > 0) {
    violations.push({
      file: 'web/src/styles',
      line: 1,
      message:
        'declaration ownership violated: ' + overrides + ' overridden declaration(s); only vh->dvh ' +
        'compatibility fallbacks (' + fallbackPairs + ') may repeat a property',
    });
  }
})();

// Per-file layer ownership: component stylesheets own their feature's classes.
const styleText = (name) => stripComments(readFileSync(join(ROOT, 'web/src/styles', name), 'utf8'));
const ownership = [
  ['settings.css', ['.media-nav', '.media-count', '.media-btn', '.archive-lock', '.format-failure', '.action.is-active']],
  ['format.css', ['.archive-lock', '.media-nav', '.media-count', '.settings-']],
  ['media.css', ['.archive-lock', '.format-failure', '.action.is-active', '.settings-']],
  ['archive.css', ['.format-failure', '.media-nav', '.media-count', '.settings-']],
];
for (const [file, forbidden] of ownership) {
  const text = styleText(file);
  for (const needle of forbidden) {
    if (text.includes(needle)) {
      violations.push({
        file: 'web/src/styles/' + file,
        line: 1,
        message: 'layer ownership: ' + file + ' must not define ' + JSON.stringify(needle),
      });
    }
  }
}
const requiredOwnership = [
  ['format.css', ['.action.is-active', '.format-failure-dialog']],
  ['media.css', ['.media-nav', '.media-count', '.media-btn:disabled']],
  ['archive.css', ['.archive-lock-page', '.archive-lock-dialog']],
];
for (const [file, required] of requiredOwnership) {
  const text = styleText(file);
  for (const needle of required) {
    if (!text.includes(needle)) {
      violations.push({
        file: 'web/src/styles/' + file,
        line: 1,
        message: 'layer ownership: ' + file + ' must own ' + JSON.stringify(needle),
      });
    }
  }
}

// Vendored VS Code markdown CSS: only semantic markdown element rules survive.
// The renderer consumes front matter and emits no code-line/diff/editor classes.
(function checkVendoredMarkdownCss() {
  const file = 'assets/markdown.css';
  const selectors = parseCascadeRules(readFileSync(join(ROOT, file), 'utf8')).map((rule) => rule.selector);
  const classSelectors = [...new Set(selectors.flatMap((selector) =>
    [...selector.matchAll(/\.[a-zA-Z_][\w-]*/g)].map((match) => match[0]),
  ))];
  if (classSelectors.length) {
    violations.push({
      file,
      line: 1,
      message: 'vendored markdown CSS must not carry dead class rules: ' + classSelectors.join(' '),
    });
  }
  const deadMarkers = [
    'showEditorSelection', 'code-line', 'code-active-line', 'code-block-copy-button',
    'code-csp-warning', 'scrollBeyondLastLine', 'wordWrap', 'diff-change-indicator',
    'diff-modification', 'vscode-', 'frontmatter',
  ];
  const hits = deadMarkers.filter((needle) => selectors.some((selector) => selector.includes(needle)));
  if (hits.length) {
    violations.push({
      file,
      line: 1,
      message: 'vendored markdown CSS carries VS Code-only rules no renderer path emits: ' + hits.join(', '),
    });
  }
})();

// Dead custom properties: every token defined in tokens.css/palettes-dark.css or
// the highlight palette must be referenced by CSS var() or a JS/Rust custom
// property read. Aliases are followed transitively by the fixed-point prune.
function collectFiles(dir, extensions) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...collectFiles(path, extensions));
    else if (extensions.some((extension) => name.endsWith(extension))) out.push(path);
  }
  return out;
}

let tokenCount = 0;
(function checkDeadTokens() {
  const tokenFiles = ['web/src/styles/tokens.css', 'web/src/styles/palettes-dark.css', 'assets/highlight.css'];
  const defined = new Map();
  for (const file of tokenFiles) {
    for (const match of stripComments(readFileSync(join(ROOT, file), 'utf8')).matchAll(/(--[\w-]+)\s*:/g)) {
      defined.set(match[1], file);
    }
  }
  tokenCount = defined.size;
  const runtimeFiles = [
    ...cascadeOrder.map((file) => join(ROOT, file)),
    ...collectFiles(join(ROOT, 'web/src'), ['.ts', '.tsx']),
    ...collectFiles(join(ROOT, 'src'), ['.rs']),
  ];
  const text = runtimeFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  const used = new Set();
  for (const match of text.matchAll(/var\(\s*(--[\w-]+)/g)) used.add(match[1]);
  for (const match of text.matchAll(/(?:getPropertyValue|setProperty)\(\s*['"](--[\w-]+)['"]/g)) {
    used.add(match[1]);
  }
  for (const [name, file] of defined) {
    if (!used.has(name)) {
      violations.push({
        file,
        line: 1,
        message:
          'unused custom property: ' + name +
          ' (defined but never referenced by var()/getPropertyValue/setProperty)',
      });
    }
  }
})();

if (violations.length) {
  console.error('css baseline: ' + violations.length + ' problem(s), target Chromium ' + BASELINE + '+');
  for (const item of violations) {
    console.error('  ' + item.file + ':' + item.line + ': ' + item.message);
  }
  process.exit(1);
}

console.log(
  'css baseline: ok (' + styleFiles().length + ' stylesheets, Chromium ' + BASELINE +
    '+; 0 overridden declarations, ' + fallbackPairs + ' vh->dvh fallbacks; ' + tokenCount +
    ' tokens, 0 unused; cascade order and declaration ownership enforced)',
);