import { formatReminderTime, parseReminderTime } from '../todo/reminder-time.js';

export const SCHEDULE_COLORS = ['sage', 'blue', 'amber', 'rose', 'violet'];

/**
 * Sanitize optional planning metadata without changing a task's reminder or status.
 * @param {unknown} value Persisted schedule metadata.
 * @returns {{start: number, end: number, color: string}|null} Valid positive interval, or no schedule.
 */
export function normalizeSchedule(value) {
  if (!value || typeof value !== 'object') return null;
  const { start, end, color } = value;
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)
      || end <= start || !Number.isFinite(new Date(start).getTime()) || !Number.isFinite(new Date(end).getTime())) return null;
  return { start, end, color: SCHEDULE_COLORS.includes(color) ? color : 'blue' };
}

/**
 * Find the local calendar boundaries, including daylight-saving days.
 * @param {string} day Local YYYY-MM-DD date.
 * @returns {{start: number, end: number}|null} Midnight boundaries, or null for an invalid date.
 */
export function dayRange(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const [, year, month, date] = match.map(Number);
  const start = new Date(0), end = new Date(0);
  // Some local days begin at 01:00. Normalize that boundary, but reject invalid dates.
  start.setHours(0, 0, 0, 0); start.setFullYear(year, month - 1, date);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) return null;
  end.setHours(0, 0, 0, 0); end.setFullYear(year, month - 1, date + 1);
  return { start: start.getTime(), end: end.getTime() };
}

/**
 * Format a date for the day selector without converting to UTC.
 * @param {number} timestamp Local date reference.
 * @returns {string} YYYY-MM-DD date.
 */
export function scheduleDay(timestamp = Date.now()) { return formatReminderTime(timestamp).split('T')[0]; }

/**
 * Create an editable draft, preserving an existing schedule or starting a one-hour block at the reminder time.
 * @param {object|null} item Optional task with planning metadata and/or a reminder.
 * @param {string} day Selected local day.
 * @param {number} now Reference time for the next quarter-hour default.
 * @returns {{text: string, start: string, end: string, color: string}} Local form values; reminders retain their date even outside the selected day or in the past.
 */
export function scheduleDraft(item, day, now = Date.now()) {
  const saved = normalizeSchedule(item?.schedule);
  const reminder = Number.isFinite(item?.remindAt) && Number.isFinite(new Date(item.remindAt).getTime()) ? item.remindAt : null;
  const range = dayRange(day) || dayRange(scheduleDay(now));
  const morning = new Date(range.start); morning.setHours(9, 0, 0, 0);
  const proposed = day === scheduleDay(now) ? Math.ceil((now + 1) / 900000) * 900000 : morning.getTime();
  const start = saved?.start ?? reminder ?? Math.min(proposed, range.end - 3600000);
  return { text: item?.text || '', start: formatReminderTime(start), end: formatReminderTime(saved?.end ?? start + 3600000), color: saved?.color || 'blue' };
}

/**
 * Validate a form draft while retaining separate reminder semantics.
 * @param {{text: string, start: string, end: string, color: string}} draft Form values.
 * @returns {{text: string, schedule: object}|null} Save payload, or null for incomplete/invalid input.
 */
export function parseScheduleDraft(draft) {
  const schedule = normalizeSchedule({ start: parseReminderTime(draft.start), end: parseReminderTime(draft.end), color: draft.color });
  const text = draft.text.trim();
  return text && schedule ? { text, schedule } : null;
}

/**
 * Select visible planning blocks; completed work remains in the day's history.
 * @param {Array<object>} items Shared task list.
 * @returns {Array<object>} Scheduled todo/done items; paused, cancelled and deleted work is excluded.
 */
export function scheduledItems(items) {
  return items.filter(item => !item.deleted && ['todo', 'done'].includes(item.status) && normalizeSchedule(item.schedule));
}

/**
 * Format both endpoints for block hints, including dates across midnight.
 * @param {{start:number,end:number}} schedule Interval to describe.
 * @returns {string} Local 24-hour range.
 */
export function scheduleTimeLabel(schedule) {
  const start = formatReminderTime(schedule.start), end = formatReminderTime(schedule.end);
  return start.slice(0, 10) === end.slice(0, 10)
    ? `${start.slice(11)}–${end.slice(11)}` : `${start.replace('T', ' ')} → ${end.replace('T', ' ')}`;
}
