/**
 * Java Prettier worker: pinned prettier-plugin-java + tree-sitter WASM.
 * Kept in its own worker bundle so Java plugin upgrades cannot affect the core
 * Prettier worker or other language adapters. Like the core worker, the first
 * candidate Prettier formats successfully is returned; failure is structured
 * (`parse`) and never falls back to a generic/conservative layout.
 */
import * as prettier from 'prettier/standalone';
import { isFormatFamily, type FormatFamily } from './families';
import { prettierOptionCandidates } from './prettier-options';
import { FormatWorkerError, runFormatWorker } from './worker-runtime';

function pluginOf(module: unknown): object {
  const value = module as { default?: object; parsers?: object };
  return value && typeof value === 'object' && value.parsers ? value : value?.default ?? value ?? {};
}

// Relative WASM URLs resolved from the bundled module worker drop the
// internal asset marker; re-add it so only marked asset requests are served.
const originalFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const [path, query] = raw.split('?');
  const marked = path.includes('/_assets/') && path.endsWith('.wasm')
    ? `${path}?${query ? `${query}&` : ''}__mirador=asset`
    : raw;
  return originalFetch(marked, init);
}) as typeof fetch;

let loadedPlugin: object | null = null;
async function javaPlugin(): Promise<object> {
  if (!loadedPlugin) {
    const module = await import('prettier-plugin-java');
    loadedPlugin = pluginOf(module);
  }
  return loadedPlugin;
}

runFormatWorker(async (code, family, parser) => {
  if (!isFormatFamily(family)) throw new FormatWorkerError('unsupported');
  const typedFamily: FormatFamily = family;
  const plugins: any[] = [await javaPlugin()];
  for (const options of prettierOptionCandidates(code, typedFamily, parser)) {
    try {
      return await prettier.format(code, {
        ...options,
        parser,
        plugins,
      } as never);
    } catch {
      continue;
    }
  }
  throw new FormatWorkerError('parse');
});
