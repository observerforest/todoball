import { createFeedbackStore } from './store.js';

/** Delete expired metadata for a fresh hourly event, without retries or external deliveries.
 * @param {object} event Cloudflare ScheduledController; its scheduledTime is the deletion cutoff.
 * @param {object} env Existing FEEDBACK_DB binding. Intake enablement is independent of retention.
 * @returns {Promise<void>} Resolves after at most two bounded statements; failures expose no database details.
 */
export async function cleanupFeedbackMetadata(event, env) {
  if (typeof event?.noRetry !== 'function') throw new Error('Invalid feedback cleanup event');
  event.noRetry();
  const now = Date.now(), cutoff = event.scheduledTime;
  if (event.cron !== '0 * * * *' || !Number.isSafeInteger(cutoff) || cutoff <= 0
    || cutoff > now || now - cutoff > 15 * 60 * 1000) {
    throw new Error('Invalid feedback cleanup event');
  }
  if (typeof env?.FEEDBACK_DB?.prepare !== 'function') throw new Error('Feedback cleanup storage unavailable');
  // D1 serializes these atomic deletes. Repeated events cannot delete unexpired rows.
  // Each statement is capped at 1000 rows; Cloudflare bounds D1 queries to 30 seconds.
  try { await createFeedbackStore(env.FEEDBACK_DB).cleanup(cutoff); }
  catch { throw new Error('Feedback metadata cleanup incomplete'); }
}
