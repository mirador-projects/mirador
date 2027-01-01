#!/usr/bin/env node
// Enforce the browser CSS baseline: Chromium 111.
//
// ≤111 syntax (color-mix/@container/:has/dvh/overflow: clip/...) is allowed
// directly. Features newer than 111 must be gated or omitted so 111 kernels
// never silently drop a whole declaration/rule.
//
// Usage: node tests/check-css-baseline.mjs

import { readdirSync, readFileSync } from 'node:fs';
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
// Style layering contract (Wave 4 F8 / UI-A5):
// - roots.css must stay the last stylesheet (it overrides fixed-shell scrolling);
// - each component stylesheet owns its own rules: settings.css carries settings
//   only, format.css owns source formatting, media.css owns playlist controls,
//   archive.css owns the encrypted-archive prompt;
// - the cross-layer override count may only go down. The count covers authored
//   declarations that a later stylesheet (or a later rule in the same file)
//   overwrites for the same selector, context and property; media-query and
//   print overrides with their own context are counted separately, so this is a
//   dead/duplicate-rule budget, not a ban on responsive overrides.
// ---------------------------------------------------------------------------
const styleRels = styleOrder.map((file) => relative(ROOT, file).replaceAll('\\', '/'));
const styleText = (name) => stripComments(readFileSync(join(ROOT, 'web/src/styles', name), 'utf8'));
if (styleRels.at(-1) !== 'web/src/styles/roots.css') {
  violations.push({
    file: 'web/src/app.ts',
    line: 1,
    message: `roots.css must stay the last ./styles import (got ${styleRels.at(-1) || 'none'})`,
  });
}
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
        file: `web/src/styles/${file}`,
        line: 1,
        message: `layer ownership: ${file} must not define ${JSON.stringify(needle)}`,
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
        file: `web/src/styles/${file}`,
        line: 1,
        message: `layer ownership: ${file} must own ${JSON.stringify(needle)}`,
      });
    }
  }
}

// Count declarations overridden later with the same selector/context/property.
function layerRules(text) {
  const clean = stripComments(text);
  const rules = [];
  let i = 0;
  let quote = '';
  const skipWs = () => {
    while (i < clean.length && /\s/.test(clean[i])) i += 1;
  };
  const readPrelude = () => {
    const start = i;
    let q = '';
    while (i < clean.length) {
      const ch = clean[i];
      if (q) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === q) q = '';
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        q = ch;
        i += 1;
        continue;
      }
      if (ch === '{' || ch === ';' || ch === '}') break;
      i += 1;
    }
    return clean.slice(start, i).trim();
  };
  const readBody = () => {
    let depth = 1;
    let j = i + 1;
    let q = '';
    let buf = '';
    const decls = [];
    while (j < clean.length && depth > 0) {
      const ch = clean[j];
      if (q) {
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === q) q = '';
        j += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        q = ch;
        buf += ch;
        j += 1;
        continue;
      }
      if (ch === '{') {
        depth += 1;
        buf += ch;
        j += 1;
        continue;
      }
      if (ch === '}') {
        depth -= 1;
        j += 1;
        continue;
      }
      if (ch === ';' && depth === 1) {
        const stmt = buf.trim();
        buf = '';
        const colon = stmt.indexOf(':');
        if (colon > 0) {
          let value = stmt.slice(colon + 1).trim();
          const important = /!important\s*$/.test(value);
          value = value.replace(/\s*!important\s*$/, '');
          decls.push({ prop: stmt.slice(0, colon).trim().toLowerCase(), value, important });
        }
        j += 1;
        continue;
      }
      buf += ch;
      j += 1;
    }
    i = j;
    return decls;
  };
  const walk = (context) => {
    while (i < clean.length) {
      skipWs();
      if (i >= clean.length) break;
      if (clean[i] === '}') {
        i += 1;
        return;
      }
      const prelude = readPrelude();
      if (i >= clean.length) break;
      if (clean[i] === '{') {
        i += 1;
        if (prelude.startsWith('@')) {
          const at = prelude.replace(/\s+/g, ' ');
          if (/^@(-webkit-)?keyframes/.test(at)) {
            let depth = 1;
            let j = i;
            let q = '';
            while (j < clean.length && depth > 0) {
              const ch = clean[j];
              if (q) {
                if (ch === '\\') {
                  j += 2;
                  continue;
                }
                if (ch === q) q = '';
                j += 1;
                continue;
              }
              if (ch === '"' || ch === "'") {
                q = ch;
                j += 1;
                continue;
              }
              if (ch === '{') depth += 1;
              else if (ch === '}') depth -= 1;
              j += 1;
            }
            i = j;
            continue;
          }
          if (at === '@font-face' || at === '@page' || at === '@property') {
            readBody();
            continue;
          }
          walk([...context, at]);
          continue;
        }
        const decls = readBody();
        rules.push({
          context: context.join('|'),
          selectors: prelude
            .split(',')
            .map((sel) => sel.trim().replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' '))
            .filter(Boolean),
          decls,
        });
        continue;
      }
      i += 1;
    }
  };
  walk([]);
  return rules;
}
const layerOverrides = (() => {
  const groups = new Map();
  for (const file of styleRels) {
    for (const rule of layerRules(readFileSync(join(ROOT, file), 'utf8'))) {
      for (const selector of rule.selectors) {
        for (const decl of rule.decls) {
          const key = `${rule.context}||${selector}||${decl.prop}`;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(decl);
        }
      }
    }
  }
  let overridden = 0;
  for (const list of groups.values()) {
    let winner = null;
    for (const decl of list) {
      if (winner && winner.important && !decl.important) continue;
      winner = decl;
    }
    overridden += list.filter((decl) => decl !== winner).length;
  }
  return overridden;
})();
// 578 = 550 cross-layer overrides (a later stylesheet wins for the same
// selector/context/property) + 28 same-file overrides (a later rule in the
// same file wins). The same-file 28 include 12 intentional vh→dvh fallbacks
// (2 in base.css, 4 in shell.css, 1 in m3.css, 1 in m3-components.css,
// 2 in search.css, 2 in roots.css) plus 16 other same-file overrides; all of
// them are counted, so the budget can only tighten.
const LAYER_OVERRIDE_BUDGET = 578;
if (layerOverrides > LAYER_OVERRIDE_BUDGET) {
  violations.push({
    file: 'web/src/styles',
    line: 1,
    message: `cross-layer overrides grew: ${layerOverrides} > budget ${LAYER_OVERRIDE_BUDGET}; remove dead/duplicate rules or lower the budget deliberately`,
  });
}

if (violations.length) {
  console.error(`css baseline: ${violations.length} problem(s), target Chromium ${BASELINE}+`);
  for (const item of violations) {
    console.error(`  ${item.file}:${item.line}: ${item.message}`);
  }
  process.exit(1);
}

console.log(`css baseline: ok (${styleFiles().length} stylesheets, Chromium ${BASELINE}+; ${layerOverrides} cross-layer overrides within budget ${LAYER_OVERRIDE_BUDGET})`);
