const pad = value => String(value).padStart(2, '0');

/**
 * Format a reminder using the device's local date and a 24-hour clock.
 * @param {number} timestamp Reminder time in milliseconds.
 * @returns {string} Local YYYY-MM-DDTHH:mm value without timezone conversion.
 */
export function formatReminderTime(timestamp) {
  const date = new Date(timestamp);
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Validate a local calendar date and 24-hour time without rolling invalid dates forward.
 * @param {string} value Local YYYY-MM-DDTHH:mm draft; single-digit hours are also accepted.
 * @returns {number|null} Timestamp, or null for incomplete/invalid dates and nonexistent local times.
 */
export function parseReminderTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (year < 1) return null;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
      || date.getHours() !== hour || date.getMinutes() !== minute) return null;
  return date.getTime();
}
