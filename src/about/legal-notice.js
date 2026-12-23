// Keep limits aligned with the native decoder. Local storage is an independent, untrusted input.
export const legalIds = Object.freeze(['privacy', 'rights', 'services', 'terms']);
export const bundledVersion = '2026-12-08';
const maxBytes = 64 * 1024;

export function isNoticeDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function text(value, max) {
  return typeof value === 'string' && value.trim() !== '' && !value.includes('\0') && [...value].length <= max;
}

function group(value, valid) {
  return Array.isArray(value) && value.length > 0 && value.length <= 32 && value.every(valid);
}

function section(value) {
  if (!text(value?.title, 160) || Object.keys(value).length !== 2) return false;
  return group(value.paragraphs ?? value.items, line => text(line, 4096));
}

export function isLegalNotice(value) {
  return isNoticeDate(value?.version) && typeof value.important === 'boolean'
    && text(value.title, 80) && text(value.summary, 4096) && Object.keys(value).length === 5
    && group(value.sections, section) && new TextEncoder().encode(JSON.stringify(value)).length <= maxBytes;
}
