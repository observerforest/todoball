import test from 'node:test';
import assert from 'node:assert/strict';
import { createFocusNavigation } from '../src/navigation/focus.js';

test('returning window focus does not switch or acknowledge an unread countdown over the selected stopwatch', () => {
  let mode = 'countdown', acknowledged = false, focused = 0;
  const timers = {
    openMode(kind) { mode = kind; },
    show() { mode = 'countdown'; acknowledged = true; },
    focus() { this.show(); },
  };
  const nav = createFocusNavigation({ timers, control: { focus() { focused++; } }, showPage() { nav.onShow(); } });
  nav.open('stopwatch'); assert.equal(mode, 'stopwatch'); assert.equal(acknowledged, false);
  nav.focus(); assert.equal(mode, 'stopwatch'); assert.equal(acknowledged, false); assert.equal(focused, 2);
  nav.onShow(); assert.equal(mode, 'countdown'); assert.equal(acknowledged, true);
});
