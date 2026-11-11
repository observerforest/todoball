export const categories = ['bug', 'suggestion'];
export const areas = ['capture', 'tasks', 'schedule', 'timer', 'sync', 'mcp', 'other'];
const keys = ['submission_id', 'created_at', 'category', 'area', 'message', 'contact_email', 'include_environment', 'environment', 'language'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const version = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,24})?$/;
const osVersion = /^\d{1,5}(?:\.\d{1,5}){0,4}$/;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Identify common credential patterns; this is not a complete personal-data detector.
 * @param {string} value User-entered text.
 * @returns {boolean} Whether to ask the user to remove a likely credential.
 */
export function hasCredential(value) {
  return /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/.test(value);
}

/** Validate the complete allowlisted wire request before storage or external delivery.
 * @param {unknown} input Parsed JSON.
 * @param {number} now Server time in milliseconds.
 * @returns {{error: string|null, value?: object}} Fixed error or validated request. No input is included in errors.
 */
export function validateFeedback(input, now) {
  const invalid = { error: 'invalid_request' };
  if (!object(input) || Object.keys(input).some(key => !keys.includes(key))) return invalid;
  if (typeof input.submission_id !== 'string' || !uuid.test(input.submission_id)) return invalid;
  if (typeof input.created_at !== 'string' || !iso.test(input.created_at)) return invalid;
  const created = Date.parse(input.created_at);
  if (!Number.isFinite(created) || new Date(created).toISOString().replace('.000Z', 'Z') !== input.created_at.replace('.000Z', 'Z')) return invalid;
  if (created < now - 15 * 60000 || created > now + 2 * 60000) return { error: 'expired_request' };
  // Older clients may still send these fields; new forms leave classification to support.
  if ((Object.hasOwn(input, 'category') && !categories.includes(input.category))
    || (Object.hasOwn(input, 'area') && !areas.includes(input.area))
    || !['zh', 'en'].includes(input.language)) return invalid;
  if (typeof input.message !== 'string' || !input.message.trim() || [...input.message].length > 4000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(input.message)) return invalid;
  if (input.contact_email !== undefined && (typeof input.contact_email !== 'string' || input.contact_email.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(input.contact_email))) return invalid;
  if (typeof input.include_environment !== 'boolean') return invalid;
  if (!input.include_environment && input.environment !== undefined) return invalid;
  if (input.include_environment) {
    const env = input.environment;
    if (!object(env) || Object.keys(env).length !== 3 || !['app_version', 'os_name', 'os_version'].every(key => Object.hasOwn(env, key))) return invalid;
    if (typeof env.app_version !== 'string' || !version.test(env.app_version) || !['macOS', 'Windows', 'Linux'].includes(env.os_name) || typeof env.os_version !== 'string' || !osVersion.test(env.os_version)) return invalid;
  }
  if (hasCredential(input.message)) return { error: 'sensitive_content' };
  return { error: null, value: input };
}
