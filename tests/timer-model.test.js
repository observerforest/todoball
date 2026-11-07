import test from 'node:test';
import assert from 'node:assert/strict';
import { initialTimers, restoreTimers, clockValue, changeClock, advanceTimers, formatClock, countdownReminder } from '../src/timer/model.js';

const start = (state, kind, now = 1000, id = 'countdown:first') => changeClock(state, kind, 'start', now, id);
test('stopwatch includes time spent hidden and excludes pauses', () => {
  let state = start(initialTimers(), 'stopwatch');
  assert.equal(clockValue(state, 'stopwatch', 121000), 120000);
  state = changeClock(state, 'stopwatch', 'pause', 121000);
  assert.equal(clockValue(state, 'stopwatch', 200000), 120000);
  state = start(state, 'stopwatch', 200000);
  assert.equal(clockValue(state, 'stopwatch', 205000), 125000);
  state = changeClock(state, 'stopwatch', 'reset', 205000);
  assert.equal(clockValue(state, 'stopwatch', 300000), 0);
});
test('running stopwatch survives serialization and does not double count on start', () => {
  const original = start(initialTimers(), 'stopwatch');
  const restored = restoreTimers(JSON.parse(JSON.stringify(original)));
  assert.equal(clockValue(start(restored, 'stopwatch', 5000), 'stopwatch', 6000), 5000);
});
test('countdown pause/resume keeps remaining time and replaces its notification ID', () => {
  let state = initialTimers();
  state.countdown.durationMs = state.countdown.remainingMs = 5000;
  state = start(state, 'countdown');
  assert.equal(countdownReminder(state).at, 6000);
  state = changeClock(state, 'countdown', 'pause', 3000);
  assert.equal(clockValue(state, 'countdown', 60000), 3000);
  assert.equal(countdownReminder(state), null);
  state = start(state, 'countdown', 60000, 'countdown:resumed');
  assert.equal(countdownReminder(state).at, 63000);
  assert.equal(countdownReminder(state).id, 'countdown:resumed');
});
test('an expired hidden countdown finishes once and keeps its pending notification', () => {
  const running = start(initialTimers(), 'countdown');
  const state = advanceTimers(running, 9000000);
  assert.equal(state.countdown.status, 'finished');
  assert.equal(clockValue(state, 'countdown', 9000000), 0);
  assert.equal(advanceTimers(state, 10000000), state);
  assert.ok(countdownReminder(state));
  state.countdown.notified = true;
  assert.equal(countdownReminder(state), null);
});
test('expired restored countdown ends immediately; replay uses the original duration', () => {
  const running = start(initialTimers(), 'countdown');
  let state = advanceTimers(restoreTimers(JSON.parse(JSON.stringify(running))), 9000000);
  assert.equal(state.countdown.status, 'finished');
  state = start(state, 'countdown', 9000000, 'countdown:new');
  assert.equal(clockValue(state, 'countdown', 9000000), state.countdown.durationMs);
});
test('each clock keeps its task association and reset preserves it', () => {
  let state = initialTimers();
  state.stopwatch.task = { id: 'a', text: '写周报' };
  state.countdown.task = { id: 'b', text: '喝水' };
  state = start(start(state, 'stopwatch'), 'countdown');
  const countdown = state.countdown;
  state = changeClock(state, 'stopwatch', 'reset', 2000);
  assert.equal(state.countdown, countdown);
  assert.equal(state.stopwatch.task.id, 'a');
  assert.match(countdownReminder(state).text, /喝水/);
});
test('zero is not displayed before a countdown ends, and hours do not wrap', () => {
  assert.equal(formatClock(1, true), '00:00:01');
  assert.equal(formatClock(999), '00:00:00');
  assert.equal(formatClock(25 * 3600000), '25:00:00');
  assert.equal(formatClock(-1000, true), '00:00:00');
});
test('malformed persisted states fall back to valid idle clocks', () => {
  const state = restoreTimers({ mode: 'invalid', stopwatch: { elapsedMs: Infinity }, countdown: { durationMs: 0, status: 'running' } });
  assert.deepEqual(state, initialTimers());
});
test('paused countdown survives reopening without counting the closed interval', () => {
  let state = start(initialTimers(), 'countdown');
  state = changeClock(state, 'countdown', 'pause', 3000);
  const restored = restoreTimers(JSON.parse(JSON.stringify(state)));
  assert.equal(clockValue(restored, 'countdown', 9000000), state.countdown.remainingMs);
});
