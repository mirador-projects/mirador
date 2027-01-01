// Application-shell payload and navigation types shared by the shell modules.

import type { LoadingScene } from "../../ui/loading-scenes";

export interface PagePayload {
  status: number;
  pageKind: string;
  title: string;
  rel: string;
  topbarTitle: string | null;
  gapCrumb: string | null;
  body: string;
  islands: string[];
  hasToc: boolean;
  sourceLite: boolean;
  currentPath: string;
  currentIsDir: boolean;
  needsHighlight: boolean;
  rootName: string;
  rootPrefix: string;
  rootHome: string;
  multiRoot: boolean;
  navApi: string;
}

export type PageApiResponse =
  | ({ kind: 'page' } & PagePayload)
  | { kind: 'redirect'; status: number; location: string }
  | { kind: 'document'; status: number }
  | { kind: 'file'; status: number }
  | { kind: 'error'; status: number; message: string };

export interface NavigateOptions {
  push: boolean;
  scene?: LoadingScene;
  message?: string;
  method?: 'GET' | 'POST';
  body?: string;
  initial?: boolean;
  /** Replace the current history entry after the new page renders. */
  replace?: boolean;
  /** True for link/form/history navigation inside the app; false for the first URL load. */
  inApp?: boolean;
}

export interface ShellApi {
  navigate: (url: string, scene?: string) => void;
}

declare global {
  interface Window {
    __miradorShell?: ShellApi;
  }
}
