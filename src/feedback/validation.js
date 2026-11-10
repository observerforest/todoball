const categories = ['bug', 'suggestion'];
const areas = ['capture', 'tasks', 'schedule', 'timer', 'sync', 'mcp', 'other'];
const secret = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bsk-[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{16}\b/;

/** @param {object} draft In-memory, user-entered form. @returns {string|null} Known error key; no input is echoed. This only catches recognizable credentials, not all sensitive information. */
export function draftProblem(draft) {
  if (!categories.includes(draft.category) || !areas.includes(draft.area)) return 'invalid_request';
  if (typeof draft.message !== 'string' || !draft.message.trim()) return 'empty_message';
  if ([...draft.message.trim()].length > 4000) return 'too_long';
  if (secret.test(draft.message)) return 'sensitive_content';
  if (typeof draft.contactEmail !== 'string') return 'invalid_email';
  const email = draft.contactEmail.trim();
  if (email && (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))) return 'invalid_email';
  return null;
}

/** @param {unknown} value Native opt-in result. @returns {boolean} Whether it contains exactly the three displayable, non-identifying environment fields. */
export function environmentIsValid(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === 'app_version,os_name,os_version'
    && typeof value.app_version === 'string' && value.app_version.length <= 64
    && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value.app_version)
    && ['macOS', 'Windows', 'Linux'].includes(value.os_name)
    && typeof value.os_version === 'string' && /^\d{1,5}(?:\.\d{1,5}){0,4}$/.test(value.os_version);
}

const rejectionCodes = ['invalid_request', 'sensitive_content', 'rate_limited', 'unavailable', 'expired_request'];
/** @param {unknown} result Untrusted response. @param {string} id Expected request reference. @returns {boolean} True only for the agreed minimal response schema. */
export function responseIsValid(result, id) {
  if (!result || typeof result !== 'object' || Object.keys(result).sort().join(',') !== 'error_code,status,submission_id' || result.submission_id !== id) return false;
  if (result.status === 'accepted') return result.error_code === null;
  if (result.status === 'unknown') return result.error_code === 'delivery_unknown';
  return result.status === 'rejected' && rejectionCodes.includes(result.error_code);
}
