function changes(result) {
  if (result?.success !== true || !Number.isSafeInteger(result?.meta?.changes) || result.meta.changes < 0) throw new Error('Storage outcome unknown');
  return result.meta.changes;
}
async function changedOne(statement) { if (changes(await statement.run()) !== 1) throw new Error('Storage update unconfirmed'); }

/** Store only short-lived metadata using parameterized atomic SQLite statements.
 * @param {object} db Cloudflare D1 binding; no user text, contact email or raw IP is accepted by this interface.
 * @returns {object} Claim, state, bounded quota and expiry operations. Storage failures propagate to fail closed.
 */
export function createFeedbackStore(db) {
  return {
    get(id) { return db.prepare('SELECT submission_id, created_at, expires_at, email_status, issue_status, issue_number FROM submissions WHERE submission_id = ?1').bind(id).first(); },
    async claim(id, now) {
      return changes(await db.prepare("INSERT OR IGNORE INTO submissions (submission_id, created_at, expires_at, email_status, issue_status, issue_number) VALUES (?1, ?2, ?3, 'pending', 'not_started', NULL)").bind(id, now, now + 86400000).run()) === 1;
    },
    email(id, status) {
      if (!['accepted', 'unknown'].includes(status)) throw new Error('Invalid email state');
      return changedOne(db.prepare('UPDATE submissions SET email_status = ?2 WHERE submission_id = ?1').bind(id, status));
    },
    issue(id, status, number = null) {
      if (!['pending', 'created', 'unknown'].includes(status) || (number !== null && (!Number.isSafeInteger(number) || number < 1))) throw new Error('Invalid issue state');
      return changedOne(db.prepare('UPDATE submissions SET issue_status = ?2, issue_number = ?3 WHERE submission_id = ?1').bind(id, status, number));
    },
    async consume(bucket, start, maximum, expires) {
      const outcome = await db.prepare('INSERT INTO rate_limits (bucket, window_start, count, expires_at) VALUES (?1, ?2, 1, ?3) ON CONFLICT (bucket, window_start) DO UPDATE SET count = rate_limits.count + 1 WHERE rate_limits.count < ?4').bind(bucket, start, expires, maximum).run();
      return changes(outcome) === 1;
    },
    async cleanup(now) {
      if (!Number.isSafeInteger(now) || now <= 0) throw new Error('Invalid cleanup time');
      // Two bounded deletes only. Never loop, resend, touch mail/issues, or accept a request-supplied time.
      changes(await db.prepare('DELETE FROM submissions WHERE submission_id IN (SELECT submission_id FROM submissions WHERE expires_at <= ?1 ORDER BY expires_at LIMIT 1000)').bind(now).run());
      changes(await db.prepare('DELETE FROM rate_limits WHERE rowid IN (SELECT rowid FROM rate_limits WHERE expires_at <= ?1 ORDER BY expires_at LIMIT 1000)').bind(now).run());
    },
  };
}
