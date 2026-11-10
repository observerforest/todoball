/** Bound an external wait without retrying it. A timeout means unknown, not cancelled or rejected delivery.
 * @param {Promise<unknown>} operation One already-started bounded operation.
 * @param {number} milliseconds Absolute wait budget for this call.
 * @returns {Promise<unknown>} Original result or fixed timeout error without provider text.
 */
export async function withDeadline(operation, milliseconds) {
  let timer;
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Operation outcome unknown')), milliseconds); })]); }
  finally { clearTimeout(timer); }
}
