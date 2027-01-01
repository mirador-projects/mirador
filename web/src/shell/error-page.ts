/**
 * Client error-page fallback built from the server shell's contract.
 *
 * The status→heading table, error card markup, network-failure copy and the
 * error-page island manifest are owned by `src/http/page/error.rs` and
 * serialized into the shell body (`data-error-*` plus the inert
 * `<template id="error-page-template">`). The client only clones the template
 * and fills in the heading/message; it keeps no second list of islands,
 * titles or markup.
 */

import { DATA_ATTRS } from '../contracts/dom';

export interface ErrorPageContract {
  islands: string[];
  titles: Record<string, string>;
  networkMessage: string;
  template: HTMLTemplateElement;
}

let cached: ErrorPageContract | null = null;

function readTitles(raw: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("error page title table is missing from the app shell");
  }
  const titles: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === "string") titles[key] = value;
  }
  if (!titles.default || !titles.serverError) {
    throw new Error("error page title table is incomplete");
  }
  return titles;
}

/** Read and validate the server-emitted error-page contract. */
export function errorPageContract(): ErrorPageContract {
  if (cached) return cached;
  const body = document.body;
  const template = document.getElementById("error-page-template");
  if (!(template instanceof HTMLTemplateElement)) {
    throw new Error("error page template is missing from the app shell");
  }
  const islands = (body.getAttribute(DATA_ATTRS.errorIslands) || "").split(/\s+/).filter(Boolean);
  if (islands.length === 0) {
    throw new Error("error page island manifest is missing from the app shell");
  }
  const networkMessage = body.getAttribute(DATA_ATTRS.errorNetworkMessage) || "";
  if (!networkMessage) {
    throw new Error("error page network message is missing from the app shell");
  }
  cached = {
    islands,
    titles: readTitles(body.getAttribute(DATA_ATTRS.errorTitles) || ""),
    networkMessage,
    template,
  };
  return cached;
}

/** Heading for a page-API failure status using the server-owned title table. */
export function errorPageTitle(
  status: number,
  titles: Record<string, string>,
): string {
  const exact = titles[String(status)];
  if (exact) return exact;
  if (status >= 500 && status < 600) return titles.serverError;
  return titles.default;
}

/** Clone the server error-page template and fill the heading and message. */
export function renderErrorPageBody(
  contract: ErrorPageContract,
  title: string,
  message: string,
): string {
  const host = document.createElement("div");
  host.appendChild(contract.template.content.cloneNode(true));
  const heading = host.querySelector("h1");
  const paragraph = host.querySelector("p");
  if (!heading || !paragraph) {
    throw new Error("error page template is incomplete");
  }
  heading.textContent = title;
  paragraph.textContent = message;
  return host.innerHTML;
}
