import { dayRange, scheduledItems, scheduleDay } from './model.js';

/**
 * Find unscheduled work and today's expired reminders without duplicating a planned block.
 * @param {object[]} items Shared task list.
 * @param {string} day Selected local date.
 * @param {number} now Reference time.
 * @returns {{overdue:object[], unscheduled:object[]}} Shelved/completed/cancelled/deleted tasks are excluded.
 */
export function dayTasks(items, day, now = Date.now()) {
  const range = dayRange(day), todos = items.filter(item => !item.deleted && item.status === 'todo');
  const expired = item => item.remindAt != null && item.remindAt <= now;
  const plannedToday = item => item.schedule && item.schedule.start < range.end && item.schedule.end > range.start;
  return {
    overdue: day === scheduleDay(now) ? todos.filter(item => expired(item) && !plannedToday(item)) : [],
    unscheduled: todos.filter(item => !item.schedule && !expired(item)),
  };
}

/**
 * Fit expired tasks into today's available one-hour slots, starting next whole hour.
 * @param {object[]} items Latest task snapshot, including completed blocks as occupied time.
 * @param {number} now Local reference time.
 * @returns {{id:string, schedule:{start:number,end:number,color:string}}[]} Only fitting tasks receive a patch; reminders and non-fitting work stay untouched.
 */
export function planOverdueToday(items, now = Date.now()) {
  const day = scheduleDay(now), range = dayRange(day), hour = 3600000;
  const next = new Date(now); next.setHours(next.getHours() + 1, 0, 0, 0);
  let cursor = next.getTime();
  const occupied = scheduledItems(items).map(item => item.schedule)
    .filter(slot => slot.start < range.end && slot.end > range.start).sort((a, b) => a.start - b.start);
  const patches = [];
  for (const item of dayTasks(items, day, now).overdue) {
    for (const slot of occupied) {
      if (cursor + hour <= slot.start) break;
      if (cursor < slot.end && cursor + hour > slot.start) cursor = slot.end;
    }
    if (cursor + hour > range.end) break;
    patches.push({ id: item.id, schedule: { start: cursor, end: cursor + hour, color: item.schedule?.color || 'blue' } });
    cursor += hour;
  }
  return patches;
}

/**
 * Translate a timeline offset into a bounded quarter-hour drop interval.
 * @param {string} day Local date, including 23/25-hour DST days.
 * @param {number} offset Pixel offset from the timeline start (excluding top inset).
 * @param {number} hourHeight Pixels per elapsed hour.
 * @returns {{start:number,end:number,color:string}|null} A full one-hour block within that day.
 */
export function droppedSchedule(day, offset, hourHeight) {
  const range = dayRange(day);
  if (!range || !Number.isFinite(offset) || !(hourHeight > 0)) return null;
  const start = Math.max(range.start, Math.min(range.end - 3600000, range.start + Math.round(offset / hourHeight * 4) * 900000));
  return { start, end: start + 3600000, color: 'blue' };
}
