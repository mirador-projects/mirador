/** arch-guard configuration defaults and dependency-free normalization. */

export const DEFAULT_CONFIG = Object.freeze({
  queryTools: Object.freeze(['mcp__repowise__get_context', 'mcp__repowise__get_risk']),
  queryArgumentKeys: Object.freeze(['targets', 'changed_files']),
  writeTools: Object.freeze(['write', 'edit', 'apply_patch']),
  bashTools: Object.freeze(['bash']),
  askTools: Object.freeze(['ask_user_question']),
  exemptionKeywords: Object.freeze(['阻塞', 'repowise', 'get_context', 'get_risk', '索引', 'blocked', 'blocking', 'block']),
  guardBash: true,
  resetOnCommit: true,
  resetOnHeadChange: true,
  gitCommand: 'git',
});

const STRING_LIST_FIELDS = [
  'queryTools',
  'queryArgumentKeys',
  'writeTools',
  'bashTools',
  'askTools',
  'exemptionKeywords',
];

const BOOLEAN_FIELDS = ['guardBash', 'resetOnCommit', 'resetOnHeadChange'];

function normalizeStringList(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set();
  const list = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed === '' || seen.has(trimmed)) continue;
    seen.add(trimmed);
    list.push(trimmed);
  }
  return list;
}

/**
 * Merge a raw Cordis row config with the defaults. Invalid or missing values
 * fall back to defaults; explicit arrays (including empty ones) are honored.
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
export function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const config = {};
  for (const field of STRING_LIST_FIELDS) {
    config[field] = normalizeStringList(input[field], DEFAULT_CONFIG[field]);
  }
  for (const field of BOOLEAN_FIELDS) {
    config[field] = typeof input[field] === 'boolean' ? input[field] : DEFAULT_CONFIG[field];
  }
  config.gitCommand = typeof input.gitCommand === 'string' && input.gitCommand.trim() !== ''
    ? input.gitCommand.trim()
    : DEFAULT_CONFIG.gitCommand;
  return config;
}

function validateStringListFields(input, issues) {
  for (const field of STRING_LIST_FIELDS) {
    const value = input[field];
    if (value === undefined) continue;
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
      issues.push({ message: `${field} must be an array of strings`, path: [field] });
    }
  }
}

function validateBooleanFields(input, issues) {
  for (const field of BOOLEAN_FIELDS) {
    if (input[field] !== undefined && typeof input[field] !== 'boolean') {
      issues.push({ message: `${field} must be a boolean`, path: [field] });
    }
  }
}

function validateGitCommandField(input, issues) {
  if (input.gitCommand !== undefined && (typeof input.gitCommand !== 'string' || input.gitCommand.trim() === '')) {
    issues.push({ message: 'gitCommand must be a non-empty string', path: ['gitCommand'] });
  }
}

/**
 * Check raw row config shape and report Standard Schema issues.
 * @param {unknown} raw
 * @returns {{ message: string, path?: (string|number)[] }[]}
 */
export function validateConfigShape(raw) {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    return [{ message: 'config must be an object' }];
  }
  const input = raw ?? {};
  const issues = [];
  validateStringListFields(input, issues);
  validateBooleanFields(input, issues);
  validateGitCommandField(input, issues);
  return issues;
}

/** A dependency-free Standard Schema validator used when Schemastery is unavailable. */
export function createStandardConfigSchema() {
  return {
    '~standard': {
      version: 1,
      vendor: 'arch-guard',
      validate(raw) {
        const issues = validateConfigShape(raw);
        if (issues.length > 0) return { issues };
        return { value: normalizeConfig(raw) };
      },
    },
  };
}
