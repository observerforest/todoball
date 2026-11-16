import { setLanguage } from '../src/i18n/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialTimers, changeClock, advanceTimers, acknowledgeCountdown } from '../src/timer/model.js';
import { timerPresentation } from '../src/timer/presentation.js';

const run = (state, kind, now = 1000) => changeClock(state, kind, 'start', now, 'countdown:ring');
test('idle clocks leave the ball available for the todo count', () => {
  assert.equal(timerPresentation(initialTimers(), 1000), null);
});
test('stopwatch displays elapsed time and repeats a ring every 30 minutes', () => {
  const state = run(initialTimers(), 'stopwatch');
  const first = timerPresentation(state, 1000 + 15 * 60_000);
  assert.equal(first.kind, 'stopwatch');
  assert.equal(first.label, '15:00');
  assert.equal(first.progress, .5);
  assert.equal(timerPresentation(state, 1000 + 30 * 60_000).progress, 0);
  const second = timerPresentation(state, 1000 + 37.5 * 60_000);
  assert.equal(second.label, '37:30');
  assert.equal(second.progress, .25);
});
test('countdown gets both text and ring priority when both clocks run', () => {
  let state = initialTimers();
  state.countdown.durationMs = state.countdown.remainingMs = 60000;
  state = run(run(state, 'stopwatch'), 'countdown');
  state.mode = 'stopwatch';
  const display = timerPresentation(state, 31000);
  assert.equal(display.kind, 'countdown');
  assert.equal(display.label, '00:30');
  assert.equal(display.progress, .5);
});
test('countdown ring preserves its remaining fraction while paused and drains after resume', () => {
  let state = run(initialTimers(), 'countdown');
  state = changeClock(state, 'countdown', 'pause', 301000);
  const paused = timerPresentation(state, 901000);
  assert.equal(paused.label, '20:00');
  assert.equal(paused.caption, '已暂停');
  assert.ok(Math.abs(paused.progress - .8) < 1e-12);
  assert.deepEqual(timerPresentation(state, 1801000), paused);
  state = run(state, 'countdown', 1801000);
  assert.ok(Math.abs(timerPresentation(state, 2101000).progress - .6) < 1e-12);
});
test('capsule task names follow the same running and paused priority as the clock', () => {
  let state = initialTimers();
  state.stopwatch.task = { id: 'watch', text: 'Write' };
  state.countdown.task = { id: 'count', text: 'Read' };
  state = run(run(state, 'stopwatch'), 'countdown');
  assert.equal(timerPresentation(state, 2000).taskName, 'Read');
  state = changeClock(state, 'countdown', 'pause', 2000);
  assert.equal(timerPresentation(state, 3000).taskName, 'Write');
  state.stopwatch.task = null;
  assert.equal(timerPresentation(state, 3000).taskName, '');
});
test('running stopwatch takes over from paused or finished countdown', () => {
  let state = run(run(initialTimers(), 'stopwatch'), 'countdown');
  state = changeClock(state, 'countdown', 'pause', 10000);
  assert.equal(timerPresentation(state, 20000).kind, 'stopwatch');
  state = run(state, 'countdown', 20000);
  state = advanceTimers(state, 9000000);
  assert.equal(timerPresentation(state, 9000000).kind, 'stopwatch');
});
test('both paused keeps countdown visible; resetting both restores idle', () => {
  let state = run(run(initialTimers(), 'stopwatch'), 'countdown');
  for (const kind of ['stopwatch', 'countdown']) state = changeClock(state, kind, 'pause', 11000);
  assert.equal(timerPresentation(state, 22000).kind, 'countdown');
  for (const kind of ['stopwatch', 'countdown']) state = changeClock(state, kind, 'reset', 22000);
  assert.equal(timerPresentation(state, 22000), null);
});
test('a completed countdown shows a complete ring and zero', () => {
  const state = advanceTimers(run(initialTimers(), 'countdown'), 9000000);
  const display = timerPresentation(state, 9000000);
  assert.equal(display.label, '00:00');
  assert.equal(display.progress, 1);
  assert.equal(display.caption, '时间到');
});
test('viewed completion gives the ball back to task counts or the independent stopwatch', () => {
  let state = acknowledgeCountdown(advanceTimers(run(initialTimers(), 'countdown'), 9000000));
  assert.equal(timerPresentation(state, 9000000), null);
  state = run(state, 'stopwatch', 9000000);
  const display = timerPresentation(state, 9005000);
  assert.equal(display.kind, 'stopwatch');
  assert.equal(display.label, '00:05');
  assert.equal(display.status, 'running');
});
test('long timers keep hours instead of silently wrapping minutes', () => {
  const state = run(initialTimers(), 'stopwatch');
  assert.equal(timerPresentation(state, 1000 + 25 * 3600000).label, '25:00:00');
});

// These assertions verify Chinese labels independently of the host system locale.
test.beforeEach(() => setLanguage('zh'));
