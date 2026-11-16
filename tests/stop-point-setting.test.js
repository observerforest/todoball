import test from 'node:test';
import assert from 'node:assert/strict';
import { createStopPointSetting } from '../src/settings/stop-point.js';
import { timerFixture } from './helpers/timer-dom.js';
import { setLanguage } from '../src/i18n/index.js';

test('default controls save immediately, retain disabled duration and respect bounds and presets', context => {
  const f = timerFixture(context);
  let saved = {}; const writes = [];
  createStopPointSetting({ root: f.root, read: () => saved, save: value => { saved = value; writes.push(value); } });
  assert.equal(f.controls('default-stop-point-toggle').getAttribute('aria-checked'), 'true');
  assert.equal(f.controls('default-stop-point-value').textContent, '40 分钟');
  f.controls('default-stop-point-more').click();
  assert.equal(saved.stopPointMinutes, 45);
  f.controls('default-stop-point-toggle').click();
  assert.deepEqual(saved, { stopPointEnabled: false, stopPointMinutes: 45 });
  assert.equal(f.controls('default-stop-point-more').disabled, true);
  const count = writes.length;
  f.root.querySelector('[data-stop-preset="90"]').dispatchEvent({ type: 'click' });
  assert.equal(writes.length, count);
  f.controls('default-stop-point-toggle').click();
  assert.equal(f.controls('default-stop-point-value').textContent, '45 分钟');
  for (const minutes of [25, 40, 60, 90]) {
    f.root.querySelector(`[data-stop-preset="${minutes}"]`).click();
    assert.equal(saved.stopPointMinutes, minutes);
  }
  for (let i = 0; i < 60; i++) f.controls('default-stop-point-more').click();
  assert.equal(saved.stopPointMinutes, 240);
  for (let i = 0; i < 60; i++) f.controls('default-stop-point-less').click();
  assert.equal(saved.stopPointMinutes, 5);
});

test('settings translations update and save failures are visible', context => {
  const f = timerFixture(context);
  const view = createStopPointSetting({ root: f.root, read: () => ({}), save() { throw new Error('Storage unavailable'); } });
  f.controls('default-stop-point-more').click();
  assert.ok(f.controls('default-stop-point-error').textContent);
  setLanguage('en'); view.refresh();
  assert.equal(f.controls('default-stop-point-label').textContent, 'Default stop point');
  context.after(() => setLanguage('zh'));
});

// These assertions verify Chinese labels independently of the host system locale.
test.beforeEach(() => setLanguage('zh'));
