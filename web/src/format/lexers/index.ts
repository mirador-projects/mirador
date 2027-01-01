import type { FormatFamily } from '../families';
import { readCFamilyRaw } from './cfamily';
import { readCStyleRaw } from './cstyle';
import { readCssRaw } from './css';
import { readGoRaw } from './go';
import { readLuaRaw } from './lua';
import { readMarkupRaw } from './markup';
import { readPythonRaw } from './python';
import { readRustRaw } from './rust';
import { readTomlRaw } from './toml';
import {
  readGraphqlRaw,
  readMarkdownRaw,
  readPropertyRaw,
  readShellRaw,
  readYamlRaw,
  yamlBlockScalarSpans,
} from './text';
import type { RawMatch, RawSpan, ScanState } from './shared';

/** Dispatch to the family's raw-span reader; every family is exhaustive. */
export function readRaw(
  text: string,
  index: number,
  family: FormatFamily,
  state: ScanState,
): RawMatch | null {
  switch (family) {
    case 'clike':
    case 'java':
    case 'json':
    case 'json5':
    case 'jsonc':
      return readCStyleRaw(text, index, family, state);
    case 'css':
    case 'scss':
    case 'less':
      return readCssRaw(text, index, family);
    case 'html':
    case 'xml':
      return readMarkupRaw(text, index, family);
    case 'yaml':
      return readYamlRaw(text, index);
    case 'properties':
    case 'ini':
      return readPropertyRaw(text, index, family);
    case 'markdown':
      return readMarkdownRaw(text, index);
    case 'graphql':
      return readGraphqlRaw(text, index);
    case 'shell':
      return readShellRaw(text, index);
    case 'rust':
      return readRustRaw(text, index);
    case 'go':
      return readGoRaw(text, index);
    case 'python':
      return readPythonRaw(text, index);
    case 'c-family':
      return readCFamilyRaw(text, index);
    case 'lua':
      return readLuaRaw(text, index);
    case 'toml':
      return readTomlRaw(text, index);
    default: {
      const exhaustive: never = family;
      return exhaustive;
    }
  }
}

export function blockSpans(text: string, family: FormatFamily): RawSpan[] {
  if (family === 'yaml') return yamlBlockScalarSpans(text);
  return [];
}

export type { RawMatch, RawSpan, ScanState };
