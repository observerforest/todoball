import test from 'node:test';
import assert from 'node:assert/strict';
import { initialTimers, changeClock, clockValue } from '../src/timer/model.js';
import { isLinkableTask, reconcileTaskLinks } from '../src/timer/task-link.js';

test('only undeleted todo items can be linked', () => {
  for (const status of ['todo', 'pending', 'done', 'cancelled']) {
    assert.equal(isLinkableTask({ status, deleted: false }), status === 'todo');
    assert.equal(isLinkableTask({ status, deleted: true }), false);
  }
});

test('status changes unlink both running clocks without changing their timing or notification identity', () => {
  let state = initialTimers();
  state.stopwatch.task = { id: 'stopwatch-task', text: 'Stopwatch task' };
  state.countdown.task = { id: 'countdown-task', text: 'Countdown task' };
  state = changeClock(state, 'stopwatch', 'start', 1000);
  state = changeClock(state, 'countdown', 'start', 2000, 'countdown:link-test');
  const next = reconcileTaskLinks(state, [
    { id: 'stopwatch-task', status: 'pending', deleted: false },
    { id: 'countdown-task', status: 'done', deleted: false },
  ]);
  for (const kind of ['stopwatch', 'countdown']) {
    assert.equal(next[kind].task, null);
    assert.deepEqual({ ...next[kind], task: state[kind].task }, state[kind]);
    assert.equal(clockValue(next, kind, 8000), clockValue(state, kind, 8000));
  }
  assert.equal(next.countdown.runId, state.countdown.runId);
  assert.equal(next.countdown.deadline, state.countdown.deadline);
});

test('deletion and removal unlink paused clocks while valid links keep their original state', () => {
  let state = initialTimers();
  state.stopwatch.task = { id: 'keep', text: 'Keep' };
  state.countdown.task = { id: 'remove', text: 'Remove' };
  state = changeClock(state, 'countdown', 'start', 1000, 'countdown:paused-link');
  state = changeClock(state, 'countdown', 'pause', 4000);
  const items = [{ id: 'keep', status: 'todo' }, { id: 'remove', status: 'todo' }];
  assert.equal(reconcileTaskLinks(state, items), state);
  const next = reconcileTaskLinks(state, [{ id: 'keep', status: 'todo' }, { id: 'remove', status: 'todo', deleted: true }]);
  assert.equal(next.stopwatch, state.stopwatch);
  assert.equal(next.countdown.task, null);
  assert.equal(next.countdown.status, 'paused');
  assert.equal(next.countdown.remainingMs, state.countdown.remainingMs);
  assert.equal(reconcileTaskLinks(state, []).stopwatch.task, null);
});

test('startup placeholders preserve restored links, but a loaded empty task list removes them', () => {
  const state = initialTimers();
  state.stopwatch.task = { id: 'restored', text: 'Restored task' };
  assert.equal(reconcileTaskLinks(state, [], false), state);
  assert.equal(reconcileTaskLinks(state, [], true).stopwatch.task, null);
});
