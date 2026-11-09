/**
 * Parse reminder input using the operation's local clock for date-only values.
 * @param {string|null|undefined} input ISO date/time, a local date, or no reminder.
 * @param {number} [reference=Date.now()] Operation time in milliseconds, injectable for deterministic tests.
 * @returns {number|null} Reminder timestamp; throws for an invalid date or local time.
 */
export function parseTime(input, reference = Date.now()) {
  if (input == null) return null;
  const value = String(input).trim().replace(' ', 'T');
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  let ms;
  if (dateOnly) {
    const [, year, month, day] = dateOnly.map(Number);
    const clock = new Date(reference);
    const date = new Date(reference);
    date.setFullYear(year, month - 1, day);
    date.setHours(clock.getHours(), clock.getMinutes(), clock.getSeconds(), 0);
    // Reject calendar overflow and nonexistent local wall times instead of silently moving them.
    const exact = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
      && date.getHours() === clock.getHours() && date.getMinutes() === clock.getMinutes() && date.getSeconds() === clock.getSeconds();
    ms = exact ? date.getTime() : NaN;
  } else {
    ms = Date.parse(value);
  }
  if (Number.isNaN(ms)) throw new Error(`看不懂的时间：${input}。请用 2026-11-08T15:00 这种格式（本地时间）。`);
  return ms;
}
