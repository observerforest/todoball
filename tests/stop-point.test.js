import test from 'node:test';
import assert from 'node:assert/strict';
import { stopPointDefaults, stopPointDuration, createStopPoint, restoreStopPoint, reachedStopPoint, extendStopPoint, stopPointReminder, acceptStopPoint } from '../src/timer/stop-point.js';
import { initialTimers, changeClock, clockValue, restoreTimers } from '../src/timer/model.js';

const minute = 60_000;
function running(minutes = 40) {
  const state = changeClock(initialTimers(), 'stopwatch', 'start', 1000);
  state.stopwatch.stopPoint = createStopPoint(minutes * minute, 'stop-point:first');
  return state;
}

test('defaults start enabled at 40 minutes and validate saved values without changing their source', () => {
  assert.deepEqual(stopPointDefaults({}), { stopPointEnabled: true, stopPointMinutes: 40 });
  const settings = { stopPointEnabled: false, stopPointMinutes: 90 };
  assert.deepEqual(stopPointDefaults(settings), settings);
  for (const value of [null, '40', NaN, Infinity, 4, 241, 20.5]) {
    assert.equal(stopPointDefaults({ stopPointMinutes: value }).stopPointMinutes, 40);
  }
});

test('future schedule end determines duration, expired or missing schedules use defaults, and selection is bounded', () => {
  const settings = { stopPointEnabled: true, stopPointMinutes: 60 };
  const now = 10 * minute;
  assert.equal(stopPointDuration(settings, null, now), 60 * minute);
  assert.equal(stopPointDuration(settings, { schedule: { start: 0, end: 32 * minute + 1234 } }, now), 22 * minute + 1234);
  assert.equal(stopPointDuration(settings, { schedule: { start: 0, end: now } }, now), 60 * minute);
  assert.equal(stopPointDuration(settings, { schedule: { start: 0, end: now + minute } }, now), 5 * minute);
  assert.equal(stopPointDuration(settings, { schedule: { start: 0, end: now + 300 * minute } }, now), 240 * minute);
  assert.equal(stopPointDuration({ ...settings, stopPointEnabled: false }, { schedule: { start: 0, end: now + 20 * minute } }, now), null);
});

test('stop point alerts once without stopping or resetting elapsed time', () => {
  const state = running();
  const before = 1000 + 39 * minute;
  assert.equal(reachedStopPoint(state.stopwatch, clockValue(state, 'stopwatch', before)), false);
  const at = 1000 + 40 * minute;
  assert.equal(reachedStopPoint(state.stopwatch, clockValue(state, 'stopwatch', at)), true);
  const reminder = stopPointReminder(state.stopwatch, 'zh');
  assert.deepEqual(reminder, { id: 'stop-point:first', at, text: '已经 40 分钟了，要不要停下来？' });
  state.stopwatch = acceptStopPoint(state.stopwatch, reminder.id);
  assert.equal(state.stopwatch.status, 'running');
  assert.equal(clockValue(state, 'stopwatch', at + minute), 41 * minute);
  assert.equal(stopPointReminder(state.stopwatch), null);
  assert.equal(acceptStopPoint(state.stopwatch, reminder.id), state.stopwatch);
  assert.equal(reachedStopPoint(state.stopwatch, 60 * minute), true);
});

test('15 more minutes keeps elapsed time, resets delivery and ignores old receipts', () => {
  const state = running();
  state.stopwatch = acceptStopPoint(state.stopwatch, 'stop-point:first');
  const before = clockValue(state, 'stopwatch', 1000 + 40 * minute);
  state.stopwatch = extendStopPoint(state.stopwatch, before, 'stop-point:second');
  assert.equal(clockValue(state, 'stopwatch', 1000 + 40 * minute), before);
  assert.equal(state.stopwatch.stopPoint.elapsedMs, 55 * minute);
  assert.equal(state.stopwatch.stopPoint.notified, false);
  assert.equal(reachedStopPoint(state.stopwatch, before), false);
  assert.equal(stopPointReminder(state.stopwatch, 'en').at, 1000 + 55 * minute);
  assert.equal(stopPointReminder(state.stopwatch, 'en').text, '55 minutes in. Keep going?');
  assert.equal(acceptStopPoint(state.stopwatch, 'stop-point:first'), state.stopwatch);
  assert.equal(reachedStopPoint(state.stopwatch, 55 * minute), true);
  state.stopwatch = acceptStopPoint(state.stopwatch, 'stop-point:second');
  assert.equal(stopPointReminder(state.stopwatch), null);
});

test('a late extension grants another 15 minutes and accumulated stop points may exceed 240 minutes', () => {
  const state = running();
  const late = extendStopPoint(state.stopwatch, 70 * minute, 'stop-point:late');
  assert.equal(late.stopPoint.elapsedMs, 85 * minute);
  assert.equal(reachedStopPoint(late, 70 * minute), false);
  const long = extendStopPoint(running(240).stopwatch, 240 * minute, 'stop-point:long');
  assert.equal(long.stopPoint.elapsedMs, 255 * minute);
  assert.deepEqual(restoreStopPoint(long.stopPoint), long.stopPoint);
});

test('every extension starts at the current elapsed time, even a few minutes after the stop', () => {
  for (const elapsed of [5, 5.5, 11, 30]) {
    const state = running(5);
    const next = extendStopPoint(state.stopwatch, elapsed * minute, 'stop-point:extended');
    assert.equal(next.stopPoint.elapsedMs, (elapsed + 15) * minute);
    assert.equal(next.elapsedMs, state.stopwatch.elapsedMs);
    assert.equal(next.startedAt, state.stopwatch.startedAt);
    assert.equal(next.stopPoint.notified, false);
  }
});

test('pausing cancels the alarm and resumes against remaining elapsed duration', () => {
  let state = running();
  state = changeClock(state, 'stopwatch', 'pause', 1000 + 20 * minute);
  assert.equal(stopPointReminder(state.stopwatch), null);
  assert.equal(reachedStopPoint(state.stopwatch, clockValue(state, 'stopwatch', 1000 + 100 * minute)), false);
  state = changeClock(state, 'stopwatch', 'start', 1000 + 100 * minute);
  assert.equal(stopPointReminder(state.stopwatch).at, 1000 + 120 * minute);
  assert.equal(clockValue(state, 'stopwatch', 1000 + 119 * minute), 39 * minute);
});

test('a successful receipt arriving while paused prevents a duplicate after resuming', () => {
  let state = running();
  state = changeClock(state, 'stopwatch', 'pause', 1000 + 40 * minute);
  state.stopwatch = acceptStopPoint(state.stopwatch, 'stop-point:first');
  state = changeClock(state, 'stopwatch', 'start', 1000 + 50 * minute);
  assert.equal(stopPointReminder(state.stopwatch), null);
});

test('restart and sleep preserve threshold, pending or accepted delivery, and paused elapsed time', () => {
  let state = restoreTimers(JSON.parse(JSON.stringify(running())));
  assert.equal(state.stopwatch.stopPoint.elapsedMs, 40 * minute);
  assert.equal(reachedStopPoint(state.stopwatch, clockValue(state, 'stopwatch', 1000 + 70 * minute)), true);
  assert.equal(stopPointReminder(state.stopwatch).at, 1000 + 40 * minute);
  state.stopwatch = acceptStopPoint(state.stopwatch, 'stop-point:first');
  state = restoreTimers(JSON.parse(JSON.stringify(state)));
  assert.equal(stopPointReminder(state.stopwatch), null);
  state = restoreTimers(changeClock(running(), 'stopwatch', 'pause', 1000 + 15 * minute));
  assert.equal(clockValue(state, 'stopwatch', 1000 + 1000 * minute), 15 * minute);
  assert.equal(stopPointReminder(state.stopwatch), null);
});

test('skip, legacy active clocks, and malformed saved stops never acquire an implicit alarm', () => {
  const state = changeClock(initialTimers(), 'stopwatch', 'start', 1000);
  delete state.stopwatch.stopPoint;
  assert.equal(restoreTimers(state).stopwatch.stopPoint, null);
  for (const stop of [null, {}, { elapsedMs: 0 }, { elapsedMs: NaN }, { elapsedMs: Infinity }, { elapsedMs: 40 * minute, notificationId: 'countdown:bad' }]) {
    const restored = restoreStopPoint(stop);
    assert.equal(restored, null);
    const watch = { ...state.stopwatch, stopPoint: restored };
    assert.equal(stopPointReminder(watch), null);
    assert.equal(reachedStopPoint(watch, 100000 * minute), false);
  }
});

test('ending a run clears its stop point without affecting the countdown', () => {
  const state = changeClock(running(), 'countdown', 'start', 1000, 'countdown:independent');
  const next = changeClock(state, 'stopwatch', 'reset', 2000);
  assert.equal(next.stopwatch.stopPoint, null);
  assert.deepEqual(next.countdown, state.countdown);
});
