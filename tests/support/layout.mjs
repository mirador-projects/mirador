// Shared feature layout conventions for the runner (`run-feature.mjs`) and the
// traceability gate (`check-feature-map.mjs`).
//
// One source of truth for:
//   - integration module paths and `_`-prefixed helper skipping
//   - feature id syntax
//   - fixture layout (`tests/fixtures/<category>/<subcategory>/<ID>/{README.md,root/}`)
//   - spec / integration / unit path conventions
//
// The two callers keep their own CLI behavior and error wording (the runner
// throws the first layout error, the map gate collects every issue); only the
// discovery/validation rules live here.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FEATURE_ID = /^[A-Z][A-Z0-9]*-\d{2,}$/;

export function isValidFeatureId(id) {
  return FEATURE_ID.test(id || '');
}

/**
 * Recursively list files under `dir` sorted by name; entries starting with `_`
 * are helpers and skipped (both files and directories).
 */
export function walkFeatureFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('_')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkFeatureFiles(full, predicate, out);
    else if (predicate(name, full)) out.push(full);
  }
  return out;
}

/** Integration scenario modules (`<category>/<subcategory>.mjs`, no `_` helpers). */
export function walkModuleFiles(integrationDir) {
  return walkFeatureFiles(integrationDir, (name) => name.endsWith('.mjs'));
}

/** Path of one module relative to `integrationDir`, always `/`-separated. */
export function moduleRelPath(integrationDir, file) {
  return relative(integrationDir, file).split(sep).join('/');
}

/** Split `<category>/<subcategory>.mjs`; returns null when the layout is invalid. */
export function parseModuleRel(rel) {
  const parts = String(rel).replace(/\.mjs$/, '').split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { category: parts[0], subcategory: parts[1] };
}

export async function importFeatureModule(file) {
  return import(pathToFileURL(file).href);
}

/** Canonical spec/fixture/integration/unit paths for a feature tuple. */
export function featurePaths({ category, subcategory, id }) {
  return {
    spec: `docs/features/${category}/${subcategory}/${id}.md`,
    fixture: `tests/fixtures/${category}/${subcategory}/${id}`,
    integration: `tests/integration/${category}/${subcategory}.mjs`,
    unitEntry: `tests/unit_${category}.rs`,
    unitPrefix: `tests/unit_${category}.rs::${subcategory}::`,
  };
}

export function fixtureDirFor(fixturesDir, { category, subcategory, id }) {
  return join(fixturesDir, category, subcategory, id);
}

/** Required top-level fixture entries (`root/` directory and `README.md`). */
export function missingFixtureParts(fixtureDir) {
  const missing = [];
  const root = join(fixtureDir, 'root');
  if (!existsSync(root) || !statSync(root).isDirectory()) missing.push('root/');
  if (!existsSync(join(fixtureDir, 'README.md'))) missing.push('README.md');
  return missing;
}
