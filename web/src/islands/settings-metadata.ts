import { DOM_SELECTORS } from '../contracts/dom';
/**
 * Client access to the server-rendered settings field metadata manifest.
 *
 * The server (`src/domain/settings/fields.rs`) is the single source for field
 * labels, ranges, zero policy, validation kind and client message style. The
 * settings page embeds the manifest as `#settings-field-metadata`; this module
 * parses it once and exposes typed accessors so validation code keeps no
 * hand-written field tables of its own.
 */

export interface SettingsFieldMeta {
  field: string;
  kind: string;
  validation: string;
  label: string;
  min: string | null;
  max: string | null;
  zeroAllowed: boolean;
  required: boolean;
  sizePair: boolean;
  unit: string | null;
  noDiff: boolean;
  helpKey: string | null;
  storedKey: string | null;
  /** Shared client error-copy style, e.g. `range`, `bounded`, `positive`, `size`. */
  messageStyle: string;
}

export interface SettingsPatternMeta {
  kind?: string;
  validation?: string;
  required?: boolean;
  noDiff?: boolean;
  messageStyle?: string;
}

export interface SettingsFieldMetadata {
  version: number;
  fields: Record<string, SettingsFieldMeta>;
  patterns: Record<string, SettingsPatternMeta>;
}

const EMPTY_METADATA: SettingsFieldMetadata = { version: 0, fields: {}, patterns: {} };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function normalizeField(name: string, raw: unknown): SettingsFieldMeta | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.label !== 'string' || typeof raw.messageStyle !== 'string') return null;
  return {
    field: asString(raw.field) ?? name,
    kind: asString(raw.kind) ?? '',
    validation: asString(raw.validation) ?? 'none',
    label: raw.label,
    min: asString(raw.min),
    max: asString(raw.max),
    zeroAllowed: raw.zeroAllowed === true,
    required: raw.required === true,
    sizePair: raw.sizePair === true,
    unit: asString(raw.unit),
    noDiff: raw.noDiff === true,
    helpKey: asString(raw.helpKey),
    storedKey: asString(raw.storedKey),
    messageStyle: raw.messageStyle,
  };
}

function normalizePattern(raw: unknown): SettingsPatternMeta | null {
  if (!isRecord(raw)) return null;
  return {
    kind: asString(raw.kind) ?? undefined,
    validation: asString(raw.validation) ?? undefined,
    required: typeof raw.required === 'boolean' ? raw.required : undefined,
    noDiff: typeof raw.noDiff === 'boolean' ? raw.noDiff : undefined,
    messageStyle: asString(raw.messageStyle) ?? undefined,
  };
}

/** Parse a serialized manifest; returns null when it is missing or malformed. */
export function parseSettingsMetadata(
  serialized: string | null | undefined,
): SettingsFieldMetadata | null {
  if (!serialized) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.fields) || !isRecord(parsed.patterns)) return null;
  const fields: Record<string, SettingsFieldMeta> = {};
  for (const [name, raw] of Object.entries(parsed.fields)) {
    const meta = normalizeField(name, raw);
    if (meta) fields[name] = meta;
  }
  const patterns: Record<string, SettingsPatternMeta> = {};
  for (const [name, raw] of Object.entries(parsed.patterns)) {
    const meta = normalizePattern(raw);
    if (meta) patterns[name] = meta;
  }
  return {
    version: typeof parsed.version === 'number' ? parsed.version : 0,
    fields,
    patterns,
  };
}

let cached: SettingsFieldMetadata | null = null;

/**
 * Read the manifest embedded by the server settings page (cached for the page
 * lifetime). A missing manifest is reported loudly and disables client-side
 * validation; the server remains authoritative.
 */
export function readSettingsMetadata(root: ParentNode = document): SettingsFieldMetadata {
  if (cached) return cached;
  const input = root.querySelector<HTMLInputElement>(DOM_SELECTORS.settingsFieldMetadata);
  const parsed = parseSettingsMetadata(input?.value);
  if (!parsed) {
    console.error('[mirador] settings field metadata is missing or malformed; client-side validation is disabled');
    cached = EMPTY_METADATA;
  } else {
    cached = parsed;
  }
  return cached;
}

/** Reset the cache; only for Node-level probes that swap manifests. */
export function resetSettingsMetadataCache(): void {
  cached = null;
}

export function fieldMeta(metadata: SettingsFieldMetadata, name: string): SettingsFieldMeta | null {
  return metadata.fields[name] ?? null;
}

export function patternMeta(
  metadata: SettingsFieldMetadata,
  name: string,
): { key: string; meta: SettingsPatternMeta } | null {
  for (const [key, meta] of Object.entries(metadata.patterns)) {
    if (key === name) return { key, meta };
    if (key.endsWith('*') && name.startsWith(key.slice(0, -1))) return { key, meta };
  }
  return null;
}

/** Size fields (numeric value + unit pair) in manifest order. */
export function sizeFieldNames(
  metadata: SettingsFieldMetadata = readSettingsMetadata(),
): string[] {
  return Object.entries(metadata.fields)
    .filter(([, meta]) => meta.kind === 'size' && meta.sizePair)
    .map(([name]) => name);
}
