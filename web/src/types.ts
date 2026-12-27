export type IslandWhen = 'immediate' | 'idle' | 'visible';

export type IslandCleanup = () => void;

export interface IslandDefinition {
  name: string;
  when: IslandWhen;
  /** Mount once for the lifetime of the application shell. */
  singleton?: boolean;
  root?: () => Element | null;
  mount: () => void | IslandCleanup | Promise<void | IslandCleanup>;
}

export interface IslandDiagnostics {
  mounted: string[];
  errors: string[];
  /** Names declared by the client registry, exposed for diagnostics/tests. */
  registry: string[];
}

declare global {
  interface Window {
    __miradorIslands?: IslandDiagnostics;
    hljs?: {
      highlightElement: (element: HTMLElement) => void;
      highlight: (code: string, options: { language: string; ignoreIllegals?: boolean }) => { value: string };
    };
  }
}
