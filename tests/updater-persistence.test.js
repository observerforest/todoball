import test from 'node:test';
import assert from 'node:assert/strict';
import { persistTimerState } from '../src/timer/persistence.js';
import { initialTimers, changeClock } from '../src/timer/model.js';

test('update persistence acknowledges the existing timer format and keeps active clocks intact', () => {
  const data = new Map();
  const storage = { setItem: (key, value) => data.set(key, value), getItem: key => data.get(key) };
  const state = changeClock(initialTimers(), 'stopwatch', 'start', 5000);
  persistTimerState(storage, 'test-timers', state);
  assert.deepEqual(JSON.parse(data.get('test-timers')), state);
  assert.equal(state.stopwatch.status, 'running');
});

test('failed or unacknowledged timer persistence rejects before restart', () => {
  assert.throws(() => persistTimerState({ setItem: () => { throw Error('quota'); } }, 'fake', {}));
  assert.throws(() => persistTimerState({ setItem: () => {}, getItem: () => null }, 'fake', {}));
});
