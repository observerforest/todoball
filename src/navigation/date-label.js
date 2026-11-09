import { scheduleDay, dayRange } from '../schedule/model.js';

/**
 * Describe the selected local calendar day without treating a day as 24 elapsed hours.
 * @param {string} day Selected YYYY-MM-DD date.
 * @param {'zh'|'en'} language Interface language.
 * @param {number} now Current timestamp, overridable for isolated tests.
 * @returns {{key: string|null, date: string, detail: string}} Relative heading key or absolute date, plus weekday detail.
 */
export function navigationDate(day, language, now = Date.now()) {
  const selected = new Date((dayRange(day) || dayRange(scheduleDay(now))).start);
  const reference = new Date(now);
  let key = null;
  for (const [offset, label] of [[0, 'todayTitle'], [-1, 'yesterdayTitle'], [1, 'tomorrowTitle']]) {
    const relative = new Date(reference); relative.setDate(relative.getDate() + offset);
    if (scheduleDay(relative.getTime()) === scheduleDay(selected.getTime())) key = label;
  }
  const locale = language === 'en' ? 'en-US' : 'zh-CN';
  const date = selected.toLocaleDateString(locale, { month: language === 'en' ? 'short' : 'long', day: 'numeric' });
  const weekday = selected.toLocaleDateString(locale, { weekday: language === 'en' ? 'short' : 'long' });
  return { key, date, detail: key ? `${date} ${weekday}` : weekday };
}
