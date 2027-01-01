// Formatter candidates read from the server-rendered `data-format-*` protocol.

import { isFormatFamily, type FormatFamily } from "../../format/families";
import { DATA_ATTRS } from "../../contracts/dom";

export interface FormatCandidate {
  provider: string;
  engine: string;
  worker: string;
  language: string;
  family: FormatFamily;
  filename: string;
}

export function formatCandidates(
  source: HTMLElement,
  fallback: Omit<FormatCandidate, "family"> & { family: FormatFamily | "" },
): FormatCandidate[] {
  const raw = source.getAttribute(DATA_ATTRS.formatCandidates);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const list = parsed.filter((item): item is FormatCandidate => {
          if (!item || typeof item !== "object") return false;
          const candidate = item as Record<string, unknown>;
          return (
            typeof candidate.provider === "string" &&
            typeof candidate.engine === "string" &&
            typeof candidate.worker === "string" &&
            typeof candidate.language === "string" &&
            typeof candidate.filename === "string" &&
            isFormatFamily(candidate.family)
          );
        });
        if (list.length > 0) return list;
      }
    } catch {
      // Fall back to the single-provider data attributes below.
    }
  }
  // Unknown/missing family is never guessed: only a server-provided family
  // makes the single-provider fallback usable.
  return fallback.provider && isFormatFamily(fallback.family)
    ? [{ ...fallback, family: fallback.family }]
    : [];
}
