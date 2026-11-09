import test from 'node:test';
import assert from 'node:assert/strict';
import { initialTimers, changeClock, advanceTimers } from '../src/timer/model.js';
import { focusRingProgress } from '../src/timer/focus-ring.js';

test('countdown drains from full to empty and finishes with a full ring', () => {
  let state = initialTimers();
  assert.equal(focusRingProgress(state, 'countdown', 1000), 1);
  state = changeClock(state, 'countdown', 'start', 1000, 'countdown:focus');
  assert.equal(focusRingProgress(state, 'countdown', 301000), .8);
  assert.equal(focusRingProgress(state, 'countdown', 1501000), 0);
  state = advanceTimers(state, 1501000);
  assert.equal(focusRingProgress(state, 'countdown', 1501000), 1);
});

test('stopwatch fills one ring in thirty minutes and pauses keep the same fraction', () => {
  let state = changeClock(initialTimers(), 'stopwatch', 'start', 1000);
  assert.equal(focusRingProgress(state, 'stopwatch', 901000), .5);
  assert.equal(focusRingProgress(state, 'stopwatch', 1801000), 0);
  state = changeClock(state, 'stopwatch', 'pause', 2251000);
  assert.equal(focusRingProgress(state, 'stopwatch', 9001000), .25);
});
