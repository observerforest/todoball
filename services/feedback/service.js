import { validateFeedback } from './validation.js';
import { consumeLimits } from './limits.js';
import { feedbackMail } from './mail.js';
import { feedbackIssue } from './issue.js';

const result = (id, status, error_code = null) => ({ submission_id: id, status, error_code });
function previous(id, row, now) {
  if (row && row.expires_at <= now) return result(id, 'rejected', 'expired_request');
  return row?.email_status === 'accepted' ? result(id, 'accepted') : result(id, 'unknown', 'delivery_unknown');
}

/** Deliver a validated submission once within the online deduplication window.
 * @param {unknown} input Parsed request. Invalid inputs never reach providers.
 * @param {{store:object,now:Function,ip:string,secret:string,sendMail:Function,createIssue:Function}} options Injected bounded providers and metadata-only storage.
 * @returns {Promise<object>} Accepted means email provider accepted it; issue failure does not require resubmission.
 */
export async function receiveFeedback(input, { store, now, ip, secret, sendMail, createIssue }) {
  const time = now(), checked = validateFeedback(input, time);
  const id = typeof input?.submission_id === 'string' && /^[0-9a-f-]{36}$/.test(input.submission_id) ? input.submission_id : null;
  if (checked.error) return result(id, 'rejected', checked.error);
  try {
    const existing = await store.get(id);
    if (existing) return previous(id, existing, time);
    if (!await consumeLimits(store, ip, secret, time)) return result(id, 'rejected', 'rate_limited');
    if (!await store.claim(id, time)) return previous(id, await store.get(id), time);
  } catch { return result(id, 'rejected', 'unavailable'); }
  // A persisted pending claim is the write-ahead guard. Every failure after it is non-retryable here.
  try { await sendMail(feedbackMail(checked.value, time)); }
  catch {
    try { await store.email(id, 'unknown'); } catch { /* Pending already prevents any retry. */ }
    return result(id, 'unknown', 'delivery_unknown');
  }
  try { await store.email(id, 'accepted'); }
  catch { return result(id, 'accepted'); }
  try {
    await store.issue(id, 'pending');
  } catch { return result(id, 'accepted'); }
  try {
    const number = await createIssue(feedbackIssue(checked.value, time));
    await store.issue(id, 'created', number);
  } catch {
    try { await store.issue(id, 'unknown'); } catch { /* Manual reconciliation only; never retry creation. */ }
  }
  return result(id, 'accepted');
}
