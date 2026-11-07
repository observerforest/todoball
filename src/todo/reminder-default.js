import { normalizeSchedule } from '../schedule/model.js';

/**
 * Choose the reminder editor's initial time without changing saved reminders.
 * @param {{remindAt?: number|null, schedule?: object|null}} item Task being edited.
 * @param {number} now Local clock reference for an unscheduled task's next-hour default.
 * @returns {number} Existing reminder, five minutes before the schedule, or the next whole hour. Past schedule-relative times are preserved.
 */
export function defaultReminderTime(item, now = Date.now()) {
  if (Number.isFinite(item.remindAt)) return item.remindAt;
  const schedule = normalizeSchedule(item.schedule);
  if (schedule) return schedule.start - 5 * 60 * 1000;
  const next = new Date(now);
  next.setHours(next.getHours() + 1, 0, 0, 0);
  return next.getTime();
}
