import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimers } from '../src/timer/controller.js';
import { initialTimers, changeClock, advanceTimers } from '../src/timer/model.js';
import { timerFixture } from './helpers/timer-dom.js';

for (const durationMs of [1000, 123456, 241 * 60000]) {
  test(`opening and starting preserve a saved countdown of ${durationMs} ms`, context => {
    const persisted = initialTimers();
    persisted.countdown.durationMs = persisted.countdown.remainingMs = durationMs;
    const f = timerFixture(context, persisted), timers = createTimers(f.options);
    timers.openMode('countdown');
    assert.equal(timers.snapshot().countdown.durationMs, durationMs);
    timers.toggle('countdown');
    assert.equal(timers.snapshot().countdown.deadline, 1000 + durationMs);
    assert.equal(timers.snapshot().countdown.durationMs, durationMs);
  });
}

test('mode switches keep both clocks independent and paused controls remain locked', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.toggle('stopwatch');
  timers.openMode('countdown');
  timers.toggle('countdown');
  const countdown = timers.snapshot().countdown;
  timers.toggle('stopwatch');
  timers.openMode('stopwatch');
  assert.equal(timers.snapshot().stopwatch.status, 'paused');
  assert.deepEqual(timers.snapshot().countdown, countdown);
  assert.equal(f.controls('timer-task').disabled, true);
  assert.equal(f.root.querySelector('[data-mode="countdown"]').disabled, false);
  assert.equal(f.root.querySelector('[data-running-mode="countdown"]').hidden, false);
  assert.equal(f.root.querySelector('[data-running-mode="stopwatch"]').hidden, true);
});

test('duration controls clamp explicit edits and cannot change an active or paused countdown', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.openMode('countdown');
  f.root.querySelector('[data-duration-minutes="15"]').click();
  assert.equal(timers.snapshot().countdown.durationMs, 15 * 60000);
  for (let i = 0; i < 5; i++) f.controls('timer-less').click();
  assert.equal(timers.snapshot().countdown.durationMs, 5 * 60000);
  assert.equal(f.controls('timer-less').disabled, true);
  for (let i = 0; i < 40; i++) f.controls('timer-more').click();
  assert.equal(timers.snapshot().countdown.durationMs, 180 * 60000);
  assert.equal(f.controls('timer-more').disabled, true);
  timers.toggle('countdown'); timers.toggle('countdown');
  f.root.querySelector('[data-duration-minutes="25"]').dispatchEvent({ type: 'click' });
  assert.equal(timers.snapshot().countdown.durationMs, 180 * 60000);
});

test('task start opens an occupied stopwatch without replacing or restarting its association', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.updateTasks([{ id: 'one', text: '<script>Read</script>', status: 'todo' }, { id: 'two', text: 'Write', status: 'todo' }, { id: 'done', text: 'Done', status: 'done' }]);
  assert.equal(timers.startTask('one').result, 'started');
  assert.equal(f.controls('timer-task').options[1].textContent, '<script>Read</script>');
  assert.equal(f.root.querySelector('script'), null);
  f.advance(51000);
  timers.toggle('stopwatch');
  const watch = timers.snapshot().stopwatch;
  assert.equal(timers.startTask('two').result, 'busy');
  assert.deepEqual(timers.snapshot().stopwatch, watch);
  assert.equal(timers.startTask('one').result, 'existing');
  assert.deepEqual(timers.snapshot().stopwatch, watch);
  timers.reset('stopwatch');
  assert.equal(timers.startTask('done').result, 'unavailable');
  assert.equal(timers.startTask('two').result, 'started');
  assert.equal(timers.snapshot().stopwatch.task.id, 'two');
  assert.equal(f.controls('timer-task').options.length, 3);
});

test('snapshots cannot mutate persistence and collapse delegates without altering either clock', context => {
  const f = timerFixture(context); let collapsed = 0;
  const timers = createTimers({ ...f.options, onCollapse: () => collapsed++ });
  timers.updateTasks([{ id: 'one', text: 'Read', status: 'todo' }]);
  timers.startTask('one');
  const snapshot = timers.snapshot();
  snapshot.stopwatch.task.text = 'Changed'; snapshot.stopwatch.status = 'idle';
  assert.equal(timers.snapshot().stopwatch.task.text, 'Read');
  const state = timers.snapshot();
  f.controls('timer-collapse').click();
  assert.equal(collapsed, 1);
  assert.deepEqual(timers.snapshot(), state);
  assert.ok(f.writes.every(write => write.key === 'todoball.timers.v1'));
});

test('only viewing a visible selected result acknowledges it, preserving the scheduler handoff', context => {
  const finished = advanceTimers(changeClock(initialTimers(), 'countdown', 'start', 0, 'countdown:unseen'), 9000000);
  const f = timerFixture(context, finished), timers = createTimers(f.options);
  const reminder = timers.reminder();
  timers.openMode('countdown');
  assert.equal(timers.snapshot().countdown.acknowledged, false);
  timers.openMode('stopwatch'); f.visible(true); timers.refreshLanguage();
  assert.equal(timers.snapshot().countdown.acknowledged, false);
  timers.openMode('countdown');
  assert.equal(timers.snapshot().countdown.acknowledged, true);
  assert.deepEqual(timers.reminder(), reminder);
  assert.equal(timers.handleReminder(reminder.id), true);
  assert.equal(timers.reminder(), null);
  assert.equal(timers.snapshot().countdown.acknowledged, true);
});

test('a completed countdown shows the finished ring and restarts its exact saved duration', context => {
  const persisted = initialTimers();
  persisted.countdown.durationMs = persisted.countdown.remainingMs = 1234;
  const f = timerFixture(context, persisted), timers = createTimers(f.options);
  timers.openMode('countdown'); timers.toggle();
  f.advance(2234);
  assert.equal(timers.snapshot().countdown.status, 'finished');
  assert.equal(f.overlay.dataset.status, 'finished');
  assert.equal(f.controls('timer-display').textContent, '00:00');
  assert.equal(f.controls('timer-ring-progress').getAttribute('stroke-dashoffset'), '0');
  assert.equal(f.controls('timer-duration').hidden, true);
  const firstRun = timers.snapshot().countdown.runId;
  f.controls('timer-toggle').click();
  const restarted = timers.snapshot().countdown;
  assert.equal(restarted.status, 'running');
  assert.equal(restarted.durationMs, 1234);
  assert.equal(restarted.deadline, 3468);
  assert.notEqual(restarted.runId, firstRun);
});
