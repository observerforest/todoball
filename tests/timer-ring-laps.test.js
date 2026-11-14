import test from 'node:test';
import assert from 'node:assert/strict';
import { initialTimers, changeClock } from '../src/timer/model.js';
import { timerPresentation } from '../src/timer/presentation.js';
import { createTimerView } from '../src/timer/view.js';
import { createBubble } from '../src/shell/bubble.js';
import { timerFixture } from './helpers/timer-dom.js';

const minute = 60_000;
const stopwatch = () => changeClock(initialTimers(), 'stopwatch', 'start', 1000);

for (const [minutes, foreground, background, progress] of [
  [15, 'first', 'track', .5],
  [30, 'second', 'first', 0],
  [45, 'second', 'first', .5],
  [60, 'first', 'second', 0],
  [61 + 38 / 60, 'first', 'second', 98 / 1800],
  [90, 'second', 'first', 0],
  [120, 'first', 'second', 0],
]) {
  test(`stopwatch retains the previous full ring at ${minutes} minutes`, () => {
    const display = timerPresentation(stopwatch(), 1000 + minutes * minute);
    assert.equal(display.ringForeground, foreground);
    assert.equal(display.ringBackground, background);
    assert.ok(Math.abs(display.progress - progress) < 1e-12);
  });
}

test('pause and restore preserve the same ring layers without changing persisted timer state', () => {
  const state = changeClock(stopwatch(), 'stopwatch', 'pause', 1000 + 45 * minute);
  const before = structuredClone(state);
  const first = timerPresentation(state, 1000 + 45 * minute);
  const later = timerPresentation(JSON.parse(JSON.stringify(state)), 1000 + 105 * minute);
  assert.equal(first.ringBackground, 'first');
  assert.equal(first.ringForeground, 'second');
  assert.deepEqual(later, first);
  assert.deepEqual(state, before);
});

test('focus and capsule use the same two layers through lap changes, then clear them for countdown', context => {
  const f = timerFixture(context);
  const view = createTimerView(f.root);
  const button = document.createElement('button');
  const bubble = createBubble(button, document.createElement('div'));
  const state = stopwatch();
  for (const minutes of [15, 30, 45, 60, 61 + 38 / 60, 90]) {
    const now = 1000 + minutes * minute;
    const display = timerPresentation(state, now);
    view.render(state, now);
    bubble.updateTimer({ finished: false, display });
    const foreground = Math.floor(minutes / 30) % 2 ? 'second' : 'first';
    const background = minutes < 30 ? 'track' : foreground === 'second' ? 'first' : 'second';
    for (const target of [f.overlay, button]) {
      assert.equal(target.dataset.ringForeground, foreground);
      assert.equal(target.dataset.ringBackground, background);
    }
    assert.equal(f.controls('timer-ring-progress').getAttribute('stroke-dashoffset'), String(100 * (1 - display.progress)));
    assert.equal(button.style['--timer-progress'], String(display.progress * 100));
  }
  const countdown = changeClock(initialTimers(), 'countdown', 'start', 1000, 'countdown:layers');
  countdown.mode = 'countdown';
  const display = timerPresentation(countdown, 301000);
  view.render(countdown, 301000);
  bubble.updateTimer({ finished: false, display });
  assert.equal(display.progress, .8);
  for (const target of [f.overlay, button]) {
    assert.equal(target.dataset.ringBackground, 'track');
    assert.equal(target.dataset.ringForeground, 'first');
  }
});
