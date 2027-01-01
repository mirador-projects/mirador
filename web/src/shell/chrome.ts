/**
 * Client-side page-chrome updates driven by the server-emitted
 * `body[data-shell-chrome]` contract.
 *
 * The server renders the topbar, breadcrumb, TOC rail and main content for
 * both direct pages and the fast shell, and serializes every selector and
 * element spec the client needs into `data-shell-chrome` (see
 * `src/http/page/chrome.rs`). This module consumes that contract instead of
 * hard-coding the server markup, so class/id changes cannot silently drift.
 */

import { DATA_ATTRS } from '../contracts/dom';

export interface ChromeNodeSpec {
  tag: string;
  class: string;
  id?: string;
  label?: string;
}

export interface ShellChrome {
  selectors: {
    topbar: string;
    title: string;
    actions: string;
    app: string;
    crumbs: string;
    nav: string;
    shell: string;
    toc: string;
    main: string;
    card: string;
  };
  create: {
    title: ChromeNodeSpec;
    crumbs: ChromeNodeSpec;
    toc: ChromeNodeSpec & { label: string };
  };
  states: {
    gapCrumb: string;
    toc: string;
  };
}

let cached: ShellChrome | null = null;

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error(`shell chrome contract is missing ${what}`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || !value) {
    throw new Error(`shell chrome contract is missing ${what}`);
  }
  return value;
}

function nodeSpec(value: unknown, key: string): ChromeNodeSpec {
  const spec = record(value, `create.${key}`);
  const id = typeof spec.id === "string" && spec.id ? spec.id : undefined;
  const label =
    typeof spec.label === "string" && spec.label ? spec.label : undefined;
  return {
    tag: text(spec.tag, `create.${key}.tag`),
    class: text(spec.class, `create.${key}.class`),
    id,
    label,
  };
}

function parseShellChrome(value: unknown): ShellChrome {
  const root = record(value, "selectors");
  const selectors = record(root.selectors, "selectors");
  const create = record(root.create, "create");
  const states = record(root.states, "states");
  const sel = (key: string): string => text(selectors[key], `selectors.${key}`);
  const toc = nodeSpec(create.toc, "toc");
  if (!toc.label) {
    throw new Error("shell chrome contract is missing create.toc.label");
  }
  return {
    selectors: {
      topbar: sel("topbar"),
      title: sel("title"),
      actions: sel("actions"),
      app: sel("app"),
      crumbs: sel("crumbs"),
      nav: sel("nav"),
      shell: sel("shell"),
      toc: sel("toc"),
      main: sel("main"),
      card: sel("card"),
    },
    create: {
      title: nodeSpec(create.title, "title"),
      crumbs: nodeSpec(create.crumbs, "crumbs"),
      toc: { ...toc, label: toc.label },
    },
    states: {
      gapCrumb: text(states.gapCrumb, "states.gapCrumb"),
      toc: text(states.toc, "states.toc"),
    },
  };
}

/** Read and validate the server-emitted chrome contract (cached per document). */
export function shellChrome(): ShellChrome {
  if (cached) return cached;
  const raw = document.body.getAttribute(DATA_ATTRS.shellChrome) || "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  cached = parseShellChrome(parsed);
  return cached;
}

function createChromeNode(spec: ChromeNodeSpec): HTMLElement {
  const element = document.createElement(spec.tag);
  element.className = spec.class;
  if (spec.id) element.id = spec.id;
  if (spec.label) element.setAttribute("aria-label", spec.label);
  return element;
}

export function setTopbarTitle(chrome: ShellChrome, title: string | null): void {
  const header = document.querySelector<HTMLElement>(chrome.selectors.topbar);
  if (!header) return;
  let host = header.querySelector<HTMLElement>(chrome.selectors.title);
  if (!title) {
    host?.remove();
    return;
  }
  if (!host) {
    host = createChromeNode(chrome.create.title);
    host.appendChild(document.createElement("h1"));
    const actions = header.querySelector(chrome.selectors.actions);
    header.insertBefore(host, actions);
  }
  let heading = host.querySelector<HTMLElement>("h1");
  if (!heading) {
    heading = document.createElement("h1");
    host.appendChild(heading);
  }
  heading.textContent = title;
}

export function setCrumbs(chrome: ShellChrome, html: string | null): void {
  const app = document.querySelector<HTMLElement>(chrome.selectors.app);
  if (!app) return;
  let crumb = app.querySelector<HTMLElement>(chrome.selectors.crumbs);
  if (!html) {
    crumb?.remove();
    app.classList.remove(chrome.states.gapCrumb);
    return;
  }
  if (!crumb) {
    crumb = createChromeNode(chrome.create.crumbs);
    const nav = app.querySelector(chrome.selectors.nav);
    app.insertBefore(crumb, nav);
  }
  crumb.innerHTML = html;
  app.classList.add(chrome.states.gapCrumb);
}

export function setTocRail(chrome: ShellChrome, hasToc: boolean): void {
  const shell = document.querySelector<HTMLElement>(chrome.selectors.shell);
  if (!shell) return;
  let rail = shell.querySelector<HTMLElement>(chrome.selectors.toc);
  if (hasToc) {
    if (!rail) {
      rail = createChromeNode(chrome.create.toc);
      shell.appendChild(rail);
    }
    shell.classList.add(chrome.states.toc);
  } else {
    rail?.remove();
    shell.classList.remove(chrome.states.toc);
  }
}
