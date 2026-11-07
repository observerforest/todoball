import test from 'node:test';
import assert from 'node:assert/strict';
import { bindAutoCollapse } from '../src/shell/auto-collapse.js';

function fixture(context) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const target = () => ({ handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; } });
  const host = target();
  const document = target();
  let picker = false;
  document.querySelector = () => picker ? {} : null;
  let allowed = true;
  let collapsed = 0;
  const control = bindAutoCollapse({ host, document, canCollapse: () => allowed, collapse: () => collapsed++ });
  return {
    ...control,
    leave: (pointerType = 'mouse') => host.handlers.pointerleave({ pointerType }),
    enter: (buttons = 0) => host.handlers.pointerenter({ buttons }),
    press: () => host.handlers.pointerdown(),
    release: () => document.handlers.pointerup(),
    allow: value => { allowed = value; },
    picker: value => { picker = value; document.handlers.change(); },
    count: () => collapsed,
  };
}

test('leaving collapses after a short grace period; returning cancels it', context => {
  const surface = fixture(context);
  surface.leave();
  context.mock.timers.tick(249);
  assert.equal(surface.count(), 0);
  surface.enter();
  context.mock.timers.tick(500);
  assert.equal(surface.count(), 0);
  surface.leave();
  context.mock.timers.tick(250);
  assert.equal(surface.count(), 1);
});

test('pinning or entering a guarded state cancels a pending collapse', context => {
  const surface = fixture(context);
  surface.leave();
  surface.allow(false);
  context.mock.timers.tick(500);
  assert.equal(surface.count(), 0);
  surface.allow(true);
  surface.refresh();
  context.mock.timers.tick(250);
  assert.equal(surface.count(), 1);
});

test('dragging out waits for release and a full grace period', context => {
  const surface = fixture(context);
  surface.press();
  surface.leave();
  context.mock.timers.tick(1000);
  assert.equal(surface.count(), 0);
  surface.release();
  context.mock.timers.tick(249);
  assert.equal(surface.count(), 0);
  context.mock.timers.tick(1);
  assert.equal(surface.count(), 1);
});

test('keyboard expansion and touch do not immediately auto-collapse', context => {
  const surface = fixture(context);
  surface.refresh();
  surface.leave('touch');
  context.mock.timers.tick(1000);
  assert.equal(surface.count(), 0);
});

test('an OS-consumed pointerup cannot disable later auto-collapse', context => {
  const surface = fixture(context);
  surface.press();
  surface.enter(0);
  surface.leave();
  context.mock.timers.tick(250);
  assert.equal(surface.count(), 1);
});

test('an open native picker defers collapse until the selection finishes', context => {
  const surface = fixture(context);
  surface.picker(true);
  surface.leave();
  context.mock.timers.tick(1000);
  assert.equal(surface.count(), 0);
  surface.picker(false);
  context.mock.timers.tick(250);
  assert.equal(surface.count(), 1);
});
