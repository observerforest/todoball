import { setLanguage } from '../src/i18n/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimers } from '../src/timer/controller.js';
import { clockValue } from '../src/timer/model.js';
import { timerFixture } from './helpers/timer-dom.js';
import { timerPresentation } from '../src/timer/presentation.js';

const minute = 60000;
const item = { id: 'fake-item', text: 'Example item', status: 'todo', schedule: { start: 0, end: 1000 + 25 * minute } };

test('initial UI and direct task start both resolve the schedule at actual start time', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.updateTasks([item]);
  f.controls('timer-task').value = item.id;
  f.controls('timer-task').dispatchEvent({ type: 'change' });
  assert.equal(f.controls('stop-point-value').textContent, '25 分钟');
  f.advance(1000 + minute);
  timers.toggle();
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 24 * minute);
  timers.reset();
  f.advance(1000 + 2 * minute);
  timers.startTask(item.id);
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 23 * minute);
});

test('one-run edits and skip never change defaults, and the next run reinitializes', context => {
  const defaults = { stopPointEnabled: true, stopPointMinutes: 40 };
  const f = timerFixture(context), timers = createTimers({ ...f.options, getStopPointDefaults: () => defaults });
  f.controls('stop-point-more').click();
  assert.equal(f.controls('stop-point-value').textContent, '45 分钟');
  timers.toggle();
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 45 * minute);
  timers.reset();
  assert.equal(f.controls('stop-point-value').textContent, '40 分钟');
  f.controls('stop-point-skip').click();
  timers.toggle();
  assert.equal(timers.snapshot().stopwatch.stopPoint, null);
  f.advance(1000 + 10000 * minute);
  assert.equal(timers.stopReminder(), null);
  assert.equal(f.controls('stop-point-reached').hidden, true);
  timers.reset(); timers.toggle();
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 40 * minute);
  assert.deepEqual(defaults, { stopPointEnabled: true, stopPointMinutes: 40 });
});

test('disabled defaults suppress even scheduled stops, but the user can enable just this run', context => {
  const defaults = { stopPointEnabled: false, stopPointMinutes: 40 };
  const f = timerFixture(context), timers = createTimers({ ...f.options, getStopPointDefaults: () => defaults });
  timers.updateTasks([item]); timers.startTask(item.id);
  assert.equal(timers.snapshot().stopwatch.stopPoint, null);
  timers.reset();
  assert.equal(f.controls('stop-point-value').textContent, '不设');
  f.controls('stop-point-skip').click();
  timers.toggle();
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 25 * minute);
  f.advance(1000 + 25 * minute);
  assert.equal(f.controls('stop-point-reached').hidden, false);
  assert.equal(timers.stopReminder().at, 1000 + 25 * minute);
  assert.equal(defaults.stopPointEnabled, false);
  timers.reset(); timers.toggle();
  assert.equal(timers.stopReminder(), null);
});

test('editing defaults affects future starts but not active or paused stops', context => {
  let defaults = { stopPointEnabled: true, stopPointMinutes: 40 };
  const f = timerFixture(context), timers = createTimers({ ...f.options, getStopPointDefaults: () => defaults });
  timers.toggle();
  const before = timers.snapshot();
  defaults = { stopPointEnabled: false, stopPointMinutes: 90 };
  timers.refreshDefaults();
  f.controls('stop-point-more').dispatchEvent({ type: 'click' });
  f.controls('stop-point-skip').dispatchEvent({ type: 'click' });
  assert.deepEqual(timers.snapshot(), before);
  timers.toggle();
  f.controls('stop-point-less').dispatchEvent({ type: 'click' });
  assert.deepEqual(timers.snapshot().stopwatch.stopPoint, before.stopwatch.stopPoint);
  timers.reset(); timers.toggle();
  assert.equal(timers.stopReminder(), null);
});

test('per-run step controls are bounded and hidden for countdown without changing it', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  for (let i = 0; i < 10; i++) f.controls('stop-point-less').click();
  assert.equal(f.controls('stop-point-value').textContent, '5 分钟');
  assert.equal(f.controls('stop-point-less').disabled, true);
  for (let i = 0; i < 60; i++) f.controls('stop-point-more').click();
  assert.equal(f.controls('stop-point-value').textContent, '240 分钟');
  assert.equal(f.controls('stop-point-more').disabled, true);
  const count = timers.snapshot().countdown;
  timers.openMode('countdown');
  assert.equal(f.controls('timer-stop-point').hidden, true);
  assert.deepEqual(timers.snapshot().countdown, count);
});

test('reaching and extending updates the cue without stopping either clock or losing elapsed time', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.toggle();
  const reminder = timers.stopReminder();
  f.advance(1000 + 40 * minute);
  assert.equal(timers.snapshot().stopwatch.status, 'running');
  assert.equal(f.controls('stop-point-reached').hidden, false);
  assert.equal(f.overlay.dataset.stopPointReached, 'true');
  const first = timers.snapshot();
  assert.equal(timerPresentation(first, 1000 + 40 * minute).stopPointReached, true);
  timers.handleStopReminder(reminder.id);
  assert.equal(timers.stopReminder(), null);
  f.controls('stop-point-extend').click();
  const next = timers.snapshot();
  assert.equal(next.stopwatch.stopPoint.elapsedMs, 55 * minute);
  assert.equal(clockValue(next, 'stopwatch', 1000 + 40 * minute), clockValue(first, 'stopwatch', 1000 + 40 * minute));
  assert.equal(f.overlay.dataset.stopPointReached, 'false');
  assert.deepEqual(next.countdown, first.countdown);
  timers.handleStopReminder(reminder.id);
  assert.equal(timers.snapshot().stopwatch.stopPoint.notified, false);
  f.advance(1000 + 55 * minute);
  assert.equal(f.controls('stop-point-reached').hidden, false);
  f.controls('stop-point-end').click();
  assert.equal(timers.snapshot().stopwatch.status, 'idle');
  assert.equal(timers.snapshot().stopwatch.stopPoint, null);
});

test('reached-stop message stays inside the dial while decision buttons stay outside it', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  const dial = f.root.querySelector('.timer-dial-content');
  const decision = f.controls('stop-point-reached');
  assert.equal(decision.parentElement, dial);
  assert.ok(dial.children.indexOf(decision) > dial.children.indexOf(f.controls('timer-status')));
  assert.equal(decision.hidden, true);
  assert.equal(f.controls('timer-stop-point').hidden, false, 'pre-start choice stays above the main actions');
  timers.toggle(); f.advance(1000 + 40 * minute);
  assert.equal(decision.hidden, false);
  assert.equal(f.controls('timer-stop-point').hidden, false, 'outside host shows the decision buttons');
  assert.equal(f.controls('stop-point-choice').hidden, true);
  for (const id of ['stop-point-end', 'stop-point-extend']) {
    assert.equal(dial.contains(f.controls(id)), false, 'action buttons do not crowd the dial');
    assert.equal(f.controls('timer-stop-point').contains(f.controls(id)), true);
  }
  assert.equal(f.controls('stop-point-decisions').hidden, false);
  timers.openMode('countdown');
  assert.equal(decision.hidden, true, 'stopwatch decision cannot appear inside the countdown dial');
  assert.equal(f.controls('timer-stop-point').hidden, true);
  timers.openMode('stopwatch');
  assert.equal(decision.hidden, false);
  f.controls('stop-point-extend').click();
  assert.equal(decision.hidden, true);
  assert.equal(f.controls('timer-stop-point').hidden, false);
  assert.equal(f.controls('stop-point-decisions').hidden, true);
});

test('saved accepted stops stay silent on controller recreation; paused clocks exclude downtime', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.toggle(); f.advance(1000 + 40 * minute);
  timers.handleStopReminder(timers.stopReminder().id);
  timers.toggle();
  const saved = JSON.parse(f.storage.get('todoball.timers.v1'));
  assert.equal(saved.stopwatch.stopPoint.notified, true);
  f.advance(1000 + 1000 * minute);
  const restored = createTimers(f.options);
  assert.equal(restored.stopReminder(), null);
  assert.equal(clockValue(restored.snapshot(), 'stopwatch', Date.now()), 40 * minute);
  restored.toggle();
  assert.equal(restored.stopReminder(), null);
});

test('stopwatch stop points do not displace the running countdown on the bubble', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.toggle('stopwatch');
  f.advance(1000 + 40 * minute);
  timers.toggle('countdown');
  const display = timerPresentation(timers.snapshot(), Date.now());
  assert.equal(display.kind, 'countdown');
  assert.equal(display.stopPointReached, false);
  assert.equal(timers.reminder().id.startsWith('countdown:'), true);
  assert.equal(timers.stopReminder().id.startsWith('stop-point:'), true);
});

test('choosing or unlinking a task preserves an explicit skip or duration for this run', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.updateTasks([item]);
  f.controls('stop-point-skip').click();
  f.controls('timer-task').value = item.id;
  f.controls('timer-task').dispatchEvent({ type: 'change' });
  assert.equal(f.controls('stop-point-value').textContent, '不设');
  timers.updateTasks([{ ...item, status: 'done' }]);
  assert.equal(f.controls('stop-point-value').textContent, '不设');
  timers.toggle();
  assert.equal(timers.stopReminder(), null);
  timers.reset();
  f.controls('stop-point-more').click();
  timers.updateTasks([item]);
  timers.startTask(item.id);
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 45 * minute);
});

test('removing a countdown task cannot reset the stopwatch pre-start choice', context => {
  const f = timerFixture(context), timers = createTimers(f.options);
  timers.updateTasks([item]);
  f.controls('stop-point-skip').click();
  timers.openMode('countdown');
  f.controls('timer-task').value = item.id;
  f.controls('timer-task').dispatchEvent({ type: 'change' });
  timers.updateTasks([{ ...item, status: 'done' }]);
  timers.openMode('stopwatch');
  timers.toggle();
  assert.equal(timers.stopReminder(), null);
});

// These assertions verify Chinese labels independently of the host system locale.
test.beforeEach(() => setLanguage('zh'));
