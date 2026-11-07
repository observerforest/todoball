import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReminderTime, parseReminderTime } from '../src/todo/reminder-time.js';

test('local 24-hour reminders retain midnight, noon and evening without AM/PM', () => {
  for (const hour of [0, 12, 23]) {
    const timestamp = new Date(2026, 10, 8, hour, 6).getTime();
    const draft = `2026-11-08T${String(hour).padStart(2, '0')}:06`;
    assert.equal(formatReminderTime(timestamp), draft);
    assert.equal(parseReminderTime(draft), timestamp);
  }
});
test('incomplete or invalid reminders are rejected rather than silently rescheduled', () => {
  for (const value of ['', 'T23:06', '2026-11-08T', '2026-11-08T24:00', '2026-11-08T23:60', '2026-11-08T11:06 PM', '2026-02-29T23:06', '2026-04-31T12:00']) {
    assert.equal(parseReminderTime(value), null, value);
  }
});
test('valid leap dates and single-digit hours resolve in local time', () => {
  assert.equal(parseReminderTime('2028-02-29T9:05'), new Date(2028, 1, 29, 9, 5).getTime());
});
