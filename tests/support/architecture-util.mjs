// Shared constants, usage error and contract-consumer helpers for the architecture checker.

export class UsageError extends Error {}

export const CONTRACT_EXPORT_REL = 'web/src/contracts/export-rules.json';
export const CONTRACT_FAMILIES_REL = 'web/src/contracts/format-families.json';

function normalizeWebPath(file) {
  return file.startsWith('web/src/') ? file.slice('web/src/'.length) : file;
}
export function isExportContractConsumer(file, files) {
  const rel = normalizeWebPath(file);
  if (rel.startsWith('contracts/')) return true;
  const text = files.get(file) || files.get('web/src/' + rel) || '';
  if (text.includes('export-rules.json')) return true;
  if (rel.endsWith('.rs') && /(?:^|\/)(?:contracts?|export_rules)(?:\.rs|\/)/i.test(rel)) return true;
  return false;
}
export function isFormatContractConsumer(file, files) {
  const rel = normalizeWebPath(file);
  if (rel.startsWith('contracts/')) return true;
  const text = files.get(file) || files.get('web/src/' + rel) || '';
  if (text.includes('format-families.json')) return true;
  if (rel.endsWith('.rs') && /(?:^|\/)(?:contracts?|format_families)(?:\.rs|\/)/i.test(rel)) return true;
  return false;
}
