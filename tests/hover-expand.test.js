import test from 'node:test';
import assert from 'node:assert/strict';
import { bindHoverExpand } from '../src/shell/hover-expand.js';

function fixture(context) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let enabled = false;
  let hovered = false;
  let opens = 0;
  const handlers = {};
  const control = bindHoverExpand({
    bubble: { addEventListener(name, fn) { handlers[name] = fn; }, matches: () => hovered },
    canExpand: () => enabled,
    expand: () => opens++,
  });
  return {
    ...control,
    enable(value = true) { enabled = value; },
    enter(pointerType = 'mouse', buttons = 0) { hovered = true; handlers.pointerenter({ pointerType, buttons }); },
    leave() { hovered = false; handlers.pointerleave(); },
    press() { handlers.pointerdown(); },
    opens: () => opens,
  };
}

test('hover respects the enabled preference and only opens after a deliberate pause', context => {
  const ball = fixture(context);
  ball.enter();
  context.mock.timers.tick(500);
  assert.equal(ball.opens(), 0);
  ball.leave();
  ball.enable();
  ball.enter();
  context.mock.timers.tick(199);
  assert.equal(ball.opens(), 0);
  context.mock.timers.tick(1);
  assert.equal(ball.opens(), 1);
});

test('leaving the ball or disabling hover cancels an imminent expansion', context => {
  const ball = fixture(context);
  ball.enable();
  ball.enter();
  ball.leave();
  context.mock.timers.tick(500);
  assert.equal(ball.opens(), 0);
  ball.enter();
  ball.enable(false);
  context.mock.timers.tick(500);
  assert.equal(ball.opens(), 0);
});

test('touch, held buttons, and starting a click or drag do not auto-expand', context => {
  const ball = fixture(context);
  ball.enable();
  ball.enter('touch');
  context.mock.timers.tick(500);
  ball.leave();
  ball.enter('mouse', 1);
  context.mock.timers.tick(500);
  ball.leave();
  ball.enter();
  ball.press();
  context.mock.timers.tick(500);
  assert.equal(ball.opens(), 0);
});

test('manual collapse under the pointer requires leaving before another hover expansion', context => {
  const ball = fixture(context);
  ball.enable();
  ball.enter();
  ball.pause();
  ball.settled();
  ball.enter();
  context.mock.timers.tick(500);
  assert.equal(ball.opens(), 0);
  ball.leave();
  ball.enter();
  context.mock.timers.tick(200);
  assert.equal(ball.opens(), 1);
});
