/**
 * Core Prettier worker: Prettier standalone plus the bundled official/community
 * plugins for web, docs and config formats. Built independently from language
 * plugins such as Java so one adapter can be upgraded without touching others.
 *
 * The lexical `family` arrives with the request (never inferred from the
 * parser). Every candidate goes through the shared content-preservation gate;
 * the first passing candidate is returned. Failure is structured: `parse` when
 * Prettier produced nothing, `content` when candidates were produced but all
 * rewritten content. There is no conservative fallback.
 */
import * as prettier from 'prettier/standalone';
import * as pluginBabel from 'prettier/plugins/babel';
import * as pluginEstree from 'prettier/plugins/estree';
import * as pluginTypescript from 'prettier/plugins/typescript';
import * as pluginPostcss from 'prettier/plugins/postcss';
import * as pluginHtml from 'prettier/plugins/html';
import * as pluginMarkdown from 'prettier/plugins/markdown';
import * as pluginYaml from 'prettier/plugins/yaml';
import * as pluginGraphql from 'prettier/plugins/graphql';
import * as pluginSvelte from 'prettier-plugin-svelte/browser';
import * as pluginXml from '@prettier/plugin-xml';
import * as pluginIni from 'prettier-plugin-ini';
import * as pluginProperties from 'prettier-plugin-properties';
import { preservesContent } from './content';
import { isFormatFamily, type FormatFamily } from './families';
import { prettierOptionCandidates } from './prettier-options';
import { FormatWorkerError, runFormatWorker } from './worker-runtime';

function pluginOf(module: unknown): object {
  const value = module as { default?: object; parsers?: object };
  return value && typeof value === 'object' && value.parsers ? value : value?.default ?? value ?? {};
}

const plugins: any[] = [
  pluginBabel,
  pluginEstree,
  pluginTypescript,
  pluginPostcss,
  pluginHtml,
  pluginMarkdown,
  pluginYaml,
  pluginGraphql,
  pluginOf(pluginSvelte),
  pluginOf(pluginXml),
  pluginOf(pluginIni),
  pluginProperties,
];

async function prettierCandidate(
  code: string,
  parser: string,
  options: Record<string, unknown>,
): Promise<string | null> {
  // Prettier's official `json-stringify` printer expands every nested
  // object/array to its own line while preserving raw number literals and
  // key order; the default `json` parser keeps fitting containers inline.
  const effectiveParser = parser === 'json' ? 'json-stringify' : parser;
  try {
    return await prettier.format(code, {
      ...options,
      parser: effectiveParser,
      plugins,
    } as never);
  } catch {
    return null;
  }
}

runFormatWorker(async (code, family, parser) => {
  if (!isFormatFamily(family)) throw new FormatWorkerError('unsupported');
  const typedFamily: FormatFamily = family;
  let produced = false;
  for (const options of prettierOptionCandidates(code, typedFamily, parser)) {
    const candidate = await prettierCandidate(code, parser, options);
    if (candidate == null) continue;
    produced = true;
    if (preservesContent(code, candidate, typedFamily)) return candidate;
  }
  // Prettier parse failure (syntax error, ...) keeps the existing failure copy;
  // only candidates that were produced but all rejected are a content failure.
  if (!produced) throw new FormatWorkerError('parse');
  throw new FormatWorkerError('content');
});
