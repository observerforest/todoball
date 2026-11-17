import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimerView } from '../src/timer/view.js';
import { initialTimers, changeClock } from '../src/timer/model.js';
import { timerFixture } from './helpers/timer-dom.js';

for (const status of ['idle', 'running', 'paused']) {
  test(`unchanged ${status} timer controls retain their pointer target across ticks`, context => {
    const f = timerFixture(context), view = createTimerView(f.root);
    let state = initialTimers();
    if (status !== 'idle') state = changeClock(state, 'stopwatch', 'start', 1000);
    if (status === 'paused') state = changeClock(state, 'stopwatch', 'pause', 1100);
    view.render(state, 1200);
    let replacements = 0;
    const button = view.toggle;
    const property = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(button), 'textContent');
    Object.defineProperty(button, 'textContent', {
      get() { return property.get.call(this); },
      set(value) { replacements++; property.set.call(this, value); },
    });
    view.render(state, 1450);
    view.render(state, 1700);
    assert.equal(replacements, 0, 'replacing a pressed text node cancels WebKit click delivery');
    const next = changeClock(state, 'stopwatch', status === 'running' ? 'pause' : 'start', 1800);
    view.render(next, 1800);
    assert.equal(replacements, 1, 'an actual state change updates the label');
  });
}
