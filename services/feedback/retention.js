function date(value) {
  const result = new Date(value);
  if (!Number.isFinite(result.valueOf())) throw new Error('Invalid retention date');
  return result;
}
function months(value, count) {
  const result = new Date(value), day = result.getUTCDate();
  result.setUTCDate(1); result.setUTCMonth(result.getUTCMonth() + count);
  const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, last)); return result;
}

/** Compute the earliest permitted deletion deadline; reopening must retain the original resolution.
 * @param {string} receivedAt Server receipt date as ISO 8601.
 * @param {string|null} firstResolvedAt First delivered-fix or explicit end-of-support date, never the latest reopening date.
 * @returns {string} UTC deadline: receipt plus 12 calendar months, capped by resolution plus 6 months.
 */
export function feedbackDeletionDate(receivedAt, firstResolvedAt) {
  const received = date(receivedAt), cap = months(received, 12);
  if (firstResolvedAt === null || firstResolvedAt === undefined) return cap.toISOString();
  const resolved = date(firstResolvedAt);
  if (resolved < received) throw new Error('Resolution precedes receipt');
  return new Date(Math.min(cap.valueOf(), months(resolved, 6).valueOf())).toISOString();
}
