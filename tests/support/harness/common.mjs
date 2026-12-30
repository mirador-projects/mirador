// Shared paths/utilities for the split integration harness.
import { spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// `tests/support/harness/common.mjs` lives two levels below the support dir;
// the repo root is the parent of `tests/` in the real tree. The copied runner
// probe in DLV-05 mirrors `run-feature.mjs` + `support/` under a temp dir
// without a `tests/` wrapper, where the support parent plays the repo root
// (matching the old `tests/support/harness.mjs` three-level dirname).
const here = dirname(fileURLToPath(import.meta.url));
const supportDir = dirname(here);
const supportParent = dirname(supportDir);

export const REPO = basename(supportParent) === 'tests' ? dirname(supportParent) : supportParent;
export const FIXTURES = join(REPO, 'tests', 'fixtures');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function hasCommand(name) {
  return spawnSync('which', [name], { encoding: 'utf8' }).status === 0;
}
