import { isActive } from '../core.js';

/**
 * Validate the exact alarm occurrence accepted by the native sender.
 * @param {unknown} receipt Native event payload.
 * @returns {boolean} Whether the payload contains an item ID and a finite alarm time.
 */
export function isReminderReceipt(receipt) {
  return !!receipt && typeof receipt.id === 'string' && receipt.id.length > 0 && Number.isFinite(receipt.at);
}

/**
 * Find an active task still waiting for this particular alarm occurrence.
 * @param {object[]} items Current task state, which may have changed while the OS was responding.
 * @param {unknown} receipt Native acceptance event; not proof that a banner was visible.
 * @returns {object|undefined} The matching task, never a completed, removed or rescheduled one.
 */
export function taskForReminderReceipt(items, receipt) {
  if (!isReminderReceipt(receipt)) return undefined;
  return items.find(item => item.id === receipt.id && item.remindAt === receipt.at &&
    !item.deleted && !item.notified && isActive(item));
}
