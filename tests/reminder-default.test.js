import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultReminderTime } from '../src/todo/reminder-default.js';

const start = new Date(2026, 10, 9, 10).getTime();
const schedule = { start, end: start + 3600000, color: 'blue' };

test('scheduled tasks start a new reminder five minutes before their start, even if already past', () => {
  const item = { remindAt: null, schedule };
  assert.equal(defaultReminderTime(item, start - 3600000), start - 300000);
  assert.equal(defaultReminderTime(item, start + 3600000), start - 300000);
  assert.equal(item.remindAt, null);
});

test('an existing reminder takes priority over the schedule and is not rescheduled on edit', () => {
  const remindAt = start - 20 * 60000;
  assert.equal(defaultReminderTime({ remindAt, schedule }), remindAt);
  assert.equal(defaultReminderTime({ remindAt, schedule: { ...schedule, start: start + 1800000 } }), remindAt);
});

test('five minutes before an early-morning schedule can fall on the previous date', () => {
  const midnight = new Date(2026, 10, 9, 0, 2).getTime();
  assert.equal(defaultReminderTime({ schedule: { ...schedule, start: midnight, end: midnight + 3600000 } }), new Date(2026, 10, 8, 23, 57).getTime());
});

test('unscheduled tasks keep the next-hour default, including next-day rollover', () => {
  const now = new Date(2026, 10, 8, 23, 48, 12).getTime();
  const expected = new Date(2026, 10, 9, 0).getTime();
  assert.equal(defaultReminderTime({}, now), expected);
  assert.equal(defaultReminderTime({ remindAt: null, schedule: { ...schedule, end: start } }, now), expected);
});
