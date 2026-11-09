import test from 'node:test';
import assert from 'node:assert/strict';
import { dayTasks, planOverdueToday, droppedSchedule } from '../src/schedule/day-tasks.js';
import { dayRange } from '../src/schedule/model.js';
const day = '2026-11-10', start = dayRange(day).start, h = 3600000;
const task = (id, fields = {}) => ({ id, status: 'todo', deleted: false, remindAt: null, schedule: null, ...fields });
const slot = (from, to) => ({ start: start + from * h, end: start + to * h, color: 'rose' });

test('today buckets exclude hidden statuses and avoid expired tasks already planned today', () => {
  const tasks = [task('late', { remindAt: start }), task('free'), task('planned', { remindAt: start, schedule: slot(10, 11) }),
    task('done', { status: 'done' }), task('pending', { status: 'pending' }), task('cancel', { status: 'cancelled' }), task('deleted', { deleted: true })];
  const buckets = dayTasks(tasks, day, start + 9 * h);
  assert.deepEqual(buckets.overdue.map(x => x.id), ['late']); assert.deepEqual(buckets.unscheduled.map(x => x.id), ['free']);
  assert.equal(dayTasks(tasks, '2026-11-11', start + 9 * h).overdue.length, 0);
});

test('batch planning skips merged overlaps and completed history; non-fitting tasks stay untouched', () => {
  const tasks = [task('a', { remindAt: start }), task('b', { remindAt: start }), task('c', { remindAt: start }),
    task('busy', { schedule: slot(20.5, 22) }), task('overlap', { status: 'done', schedule: slot(21, 23) })];
  const before = structuredClone(tasks);
  const planned = planOverdueToday(tasks, start + 18.5 * h);
  assert.deepEqual(planned.map(x => [x.id, (x.schedule.start - start) / h]), [['a', 19], ['b', 23]]);
  assert.deepEqual(tasks, before); assert.equal(planned[0].remindAt, undefined);
});

test('batch starts at next whole hour and never spills into tomorrow', () => {
  const tasks = [task('a', { remindAt: start })];
  assert.equal(planOverdueToday(tasks, start + 9 * h)[0].schedule.start, start + 10 * h);
  assert.deepEqual(planOverdueToday(tasks, start + 23 * h), []);
});

test('drop placement snaps to quarter hours and bounds the complete block within the selected day', () => {
  assert.equal(droppedSchedule(day, 9.2 * 56, 56).start, start + 9.25 * h);
  assert.equal(droppedSchedule(day, -100, 56).start, start);
  assert.equal(droppedSchedule(day, 24 * 56, 56).end, dayRange(day).end);
  assert.equal(droppedSchedule('invalid', 0, 56), null);
});

test('DST drop limits use actual local midnight boundaries', () => {
  const previous = process.env.TZ; process.env.TZ = 'America/New_York';
  try {
    for (const date of ['2026-03-08', '2026-11-01']) {
      const range = dayRange(date), drop = droppedSchedule(date, 30 * 56, 56);
      assert.equal(drop.end, range.end); assert.equal(drop.end - drop.start, h);
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
