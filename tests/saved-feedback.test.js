import test from 'node:test';
import assert from 'node:assert/strict';
import { createSavedFeedback } from '../src/shell/saved-feedback.js';

function fixture(t) {
  const previous = globalThis.matchMedia;
  let reduced = false, layouts = 0;
  globalThis.matchMedia = () => ({ matches: reduced });
  t.after(() => { globalThis.matchMedia = previous; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const classes = new Set(), handlers = {}, visibility = {};
  const ownerDocument = { hidden: false, addEventListener: (name, fn) => { visibility[name] = fn; } };
  const host = { ownerDocument, classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
    get offsetWidth() { layouts++; return 44; }, addEventListener: (name, fn) => { handlers[name] = fn; } };
  return { host, feedback: createSavedFeedback(host), active: () => classes.has('just-saved'), layouts: () => layouts,
    show: () => { ownerDocument.hidden = false; visibility.visibilitychange?.(); },
    hide: () => { ownerDocument.hidden = true; visibility.visibilitychange?.(); },
    reduce: () => { reduced = true; }, end: (target, animationName) => handlers.animationend({ target, animationName }) };
}

test('each save restarts the pulse; the shorter number animation cannot end it', t => {
  const f = fixture(t);
  f.feedback.play(); assert.equal(f.active(), true);
  f.end({}, 'saved-count'); assert.equal(f.active(), true);
  f.end(f.host, 'unrelated'); assert.equal(f.active(), true);
  t.mock.timers.tick(500); f.feedback.play();
  assert.equal(f.layouts(), 2);
  t.mock.timers.tick(300); assert.equal(f.active(), true, 'previous cleanup must be cancelled');
  f.end(f.host, 'saved-pulse'); assert.equal(f.active(), false);
});

test('a save received before the native companion is visible keeps its full pulse', t => {
  const f = fixture(t);
  f.hide(); f.feedback.play();
  assert.equal(f.active(), false, 'do not spend the animation while the restored window is still hidden');
  t.mock.timers.tick(2000);
  f.show(); assert.equal(f.active(), true);
  t.mock.timers.tick(700); assert.equal(f.active(), true);
  t.mock.timers.tick(100); assert.equal(f.active(), false);
  f.show(); assert.equal(f.active(), false, 'later visibility events must not repeat the saved pulse');
});

test('cancelling a queued pulse or enabling reduced motion cannot replay it on visibility', t => {
  const f = fixture(t);
  f.hide(); f.feedback.play(); f.feedback.cancel(); f.show();
  assert.equal(f.active(), false);
  f.hide(); f.feedback.play(); f.reduce(); f.show();
  assert.equal(f.active(), false);
});

test('reduced motion skips feedback and interrupted animations still clean up', t => {
  const f = fixture(t);
  f.feedback.play(); t.mock.timers.tick(800); assert.equal(f.active(), false);
  f.feedback.play(); f.feedback.cancel(); assert.equal(f.active(), false);
  f.reduce(); f.feedback.play(); assert.equal(f.active(), false);
  assert.equal(f.layouts(), 2, 'reduced motion does not restart either animation');
});
