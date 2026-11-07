import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { normalize, merge, newItem, touch } from '../src/core.js';
import { dayRange, normalizeSchedule, parseScheduleDraft, scheduleDay, scheduleDraft, scheduledItems } from '../src/schedule/model.js';

const start = new Date(2026, 10, 8, 9).getTime(), end = start + 3600000;

test('old data gains no schedule; malformed ranges are ignored and colors are bounded', () => {
  assert.equal(normalize({ items: [{ id: 'old', text: 'Existing', remindAt: 123 }] }).items[0].schedule, null);
  for (const schedule of [null, {}, { start: NaN, end }, { start, end: start }, { start: String(start), end }, { start, end: Infinity }]) assert.equal(normalizeSchedule(schedule), null);
  assert.deepEqual(normalizeSchedule({ start, end, color: 'url(unsafe)' }), { start, end, color: 'blue' });
});

test('file and MCP normalization/merge preserve schedule separately from reminders and accept removal', () => {
  const item = newItem({ text: 'Report', remindAt: start - 600000, schedule: { start, end, color: 'rose' } }, start - 3600000);
  const original = normalize({ items: [item] });
  const updated = normalize(original);
  touch(updated.items[0], { text: 'Updated report', notified: true }, start);
  const merged = merge(original, updated, start);
  assert.deepEqual(merged.items[0].schedule, item.schedule);
  assert.equal(merged.items[0].remindAt, start - 600000);
  touch(updated.items[0], { schedule: null }, end);
  assert.equal(merge(original, updated, end).items[0].schedule, null);
  assert.equal(merge(original, updated, end).items[0].deleted, false);
});

test('24-hour form validates date order, handles overnight blocks, and never invents a reminder', () => {
  const draft = { text: ' Night work ', start: '2026-11-08T23:30', end: '2026-11-09T00:30', color: 'violet' };
  const parsed = parseScheduleDraft(draft);
  assert.equal(parsed.text, 'Night work');
  assert.equal(parsed.schedule.end - parsed.schedule.start, 3600000);
  assert.equal(newItem(parsed).remindAt, null);
  assert.equal(parseScheduleDraft({ ...draft, end: '2026-11-08T22:30' }), null);
  assert.equal(parseScheduleDraft({ ...draft, start: '2026-11-08T25:30' }), null);
  assert.equal(parseScheduleDraft({ ...draft, text: '   ' }), null);
});

test('day defaults stay on selected day even near midnight and retain existing intervals', () => {
  const now = new Date(2026, 10, 8, 23, 59).getTime();
  const draft = scheduleDraft(null, '2026-11-08', now);
  assert.ok(draft.start.startsWith('2026-11-08T'));
  assert.ok(draft.end.startsWith('2026-11-09T00:00'));
  const existing = scheduleDraft({ text: 'Work', schedule: { start, end, color: 'sage' } }, '2026-12-01', now);
  assert.deepEqual(parseScheduleDraft(existing).schedule, { start, end, color: 'sage' });
  const range = dayRange('2026-11-08');
  assert.equal(scheduleDay(range.start), '2026-11-08');
  assert.equal(scheduleDay(range.end), '2026-11-09');
  assert.equal(dayRange('2026-02-30'), null);
});

test('new schedules start at the reminder, retaining its date and allowing a one-hour block across midnight', () => {
  const remindAt = new Date(2026, 10, 9, 23, 30).getTime();
  const item = { text: 'Reminder first', remindAt };
  for (const now of [start, remindAt + 86400000]) {
    const draft = scheduleDraft(item, '2026-11-08', now);
    assert.equal(draft.start, '2026-11-09T23:30');
    assert.equal(draft.end, '2026-11-10T00:30');
  }
  assert.equal(item.remindAt, remindAt);
  assert.equal(item.schedule, undefined);
});

test('editing an existing schedule keeps both endpoints even when the reminder is different', () => {
  const draft = scheduleDraft({ text: 'Keep plan', remindAt: start - 300000, schedule: { start, end, color: 'rose' } }, '2026-12-01', start);
  assert.deepEqual(parseScheduleDraft(draft).schedule, { start, end, color: 'rose' });
});

test('missing or invalid reminders retain the ordinary selected-day schedule default', () => {
  const expected = scheduleDraft(null, '2026-11-10', start);
  for (const remindAt of [undefined, null, NaN, Infinity, 9e15, String(start)]) {
    assert.deepEqual(scheduleDraft({ remindAt }, '2026-11-10', start), expected);
  }
});

test('completed blocks remain in history while cancelled, later and deleted tasks do not occupy time', () => {
  const items = ['todo', 'done', 'pending', 'cancelled'].map(status => ({ id: status, status, schedule: { start, end, color: 'blue' } }));
  items.push({ ...items[0], id: 'deleted', deleted: true });
  assert.deepEqual(scheduledItems(items).map(item => item.id), ['todo', 'done']);
});

test('midnight daylight-saving transitions retain a valid day with the next midnight boundary', () => {
  const moduleUrl = new URL('../src/schedule/model.js', import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { dayRange, scheduleDraft } from ${JSON.stringify(moduleUrl)};
    const range = dayRange('2026-09-06');
    assert.equal(new Date(range.start).getHours(), 1);
    assert.equal(new Date(range.end).getHours(), 0);
    assert.equal(new Date(range.end).getDate(), 7);
    assert.equal(range.end - range.start, 23 * 3600000);
    assert.equal(scheduleDraft(null, '2026-09-06', 0).start, '2026-09-06T09:00');
    assert.equal(dayRange('2026-02-30'), null);
  `], { env: { ...process.env, TZ: 'America/Santiago' } });
});
