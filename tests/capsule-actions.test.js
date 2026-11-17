import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapsuleActions } from '../src/shell/capsule-actions.js';
import { createTimers } from '../src/timer/controller.js';
import { clockValue } from '../src/timer/model.js';
import { timerFixture } from './helpers/timer-dom.js';
import { setLanguage } from '../src/i18n/index.js';

const reached = { kind: 'stopwatch', status: 'running', stopPointReached: true };

function setup(context) {
  const f = timerFixture(context), host = document.createElement('div');
  const actions = [];
  const view = createCapsuleActions({ host, onExtend: () => actions.push('extend'), onEnd: () => actions.push('end') });
  return { ...f, host, view, actions, extend: host.querySelector('[data-capsule-action="extend"]'), end: host.querySelector('[data-capsule-action="end"]') };
}

test('only an interactive reached stopwatch gets capsule actions, never a countdown or ordinary timer', context => {
  const f = setup(context);
  for (const display of [null, { ...reached, stopPointReached: false }, { kind: 'countdown', status: 'finished' }, { ...reached, status: 'idle' }]) {
    f.view.update(display, true);
    assert.equal(f.host.querySelector('.capsule-actions').hidden, true);
    f.extend.click(); f.end.click();
    assert.deepEqual(f.actions, []);
  }
  f.view.update(reached, true);
  assert.equal(f.host.querySelector('.capsule-actions').hidden, false);
  f.view.update(reached, false);
  f.extend.click(); f.end.click();
  assert.deepEqual(f.actions, []);
  f.view.update({ ...reached, status: 'paused' }, true);
  assert.equal(f.host.querySelector('.capsule-actions').hidden, false);
});

test('reached stopwatch reserves action spacing while transition temporarily disables its buttons', context => {
  const f = setup(context);
  f.view.update(reached, true);
  assert.ok(f.host.className.split(' ').includes('has-stop-actions'));
  f.view.update(reached, false);
  assert.equal(f.host.querySelector('.capsule-actions').hidden, true);
  assert.equal(f.extend.disabled, true);
  assert.equal(f.end.disabled, true);
  assert.ok(f.host.className.split(' ').includes('has-stop-actions'), 'the timer text must retain its final horizontal layout before the closing fade reveals it');
});

test('separate icon buttons include 15, localized tooltips and do not propagate click or drag initiation', context => {
  const f = setup(context);
  f.view.update(reached, true);
  assert.equal(f.extend.parentElement, f.end.parentElement);
  assert.equal(f.extend.querySelector('button'), null);
  assert.equal(f.extend.querySelector('svg').textContent.trim(), '15');
  assert.equal(f.extend.getAttribute('aria-label'), '再给 15 分钟');
  assert.equal(f.end.title, '结束');
  let stopped = 0;
  f.extend.dispatchEvent({ type: 'pointerdown', stopPropagation() { stopped++; } });
  f.extend.dispatchEvent({ type: 'click', stopPropagation() { stopped++; } });
  assert.equal(stopped, 2);
  assert.deepEqual(f.actions, ['extend']);
  setLanguage('en'); f.view.update(reached, true);
  assert.equal(f.extend.title, '15 more minutes');
  assert.equal(f.end.getAttribute('aria-label'), 'End');
  context.after(() => setLanguage('zh'));
});

test('capsule extend preserves elapsed time and countdown, hides immediately, and end resets only the stopwatch', context => {
  const f = timerFixture(context), host = document.createElement('div');
  let view;
  const timers = createTimers({ ...f.options, onIndicator: value => view?.update(value.display, true) });
  view = createCapsuleActions({ host, onExtend: () => timers.extendStop(), onEnd: () => timers.reset('stopwatch') });
  timers.toggle('stopwatch');
  f.advance(1000 + 40 * 60000);
  const elapsed = clockValue(timers.snapshot(), 'stopwatch', Date.now());
  const countdown = timers.snapshot().countdown;
  host.querySelector('[data-capsule-action="extend"]').click();
  assert.equal(clockValue(timers.snapshot(), 'stopwatch', Date.now()), elapsed);
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 55 * 60000);
  assert.deepEqual(timers.snapshot().countdown, countdown);
  assert.equal(host.querySelector('.capsule-actions').hidden, true);
  host.querySelector('[data-capsule-action="extend"]').click();
  assert.equal(timers.snapshot().stopwatch.stopPoint.elapsedMs, 55 * 60000);
  f.advance(1000 + 55 * 60000);
  host.querySelector('[data-capsule-action="end"]').click();
  assert.equal(timers.snapshot().stopwatch.status, 'idle');
  assert.deepEqual(timers.snapshot().countdown, countdown);
  assert.equal(host.querySelector('.capsule-actions').hidden, true);
});

// These assertions verify Chinese labels independently of the host system locale.
test.beforeEach(() => setLanguage('zh'));
