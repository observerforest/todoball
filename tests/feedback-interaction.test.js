import test from 'node:test';
import assert from 'node:assert/strict';
import { bindFeedbackActions } from '../src/feedback/interaction.js';

test('IME confirmation and implicit form submits cannot transmit feedback or dismiss its draft', () => {
  const panel = new EventTarget(), form = new EventTarget(), submit = new EventTarget(), back = new EventTarget();
  let sent = 0, closed = 0, now = 100;
  bindFeedbackActions({ panel, form, submit, back, now: () => now, onSubmit: () => sent++, onClose: () => closed++ });
  const key = value => { const event = new Event('keydown', { cancelable: true }); Object.defineProperty(event, 'key', { value }); panel.dispatchEvent(event); return event; };
  panel.dispatchEvent(new Event('compositionstart'));
  key('Enter'); key('Escape'); submit.dispatchEvent(new Event('click'));
  const implicit = new Event('submit', { cancelable: true }); form.dispatchEvent(implicit);
  assert.equal(implicit.defaultPrevented, true); assert.equal(sent, 0); assert.equal(closed, 0);
  panel.dispatchEvent(new Event('compositionend')); key('Escape'); submit.dispatchEvent(new Event('click'));
  assert.equal(sent, 0); assert.equal(closed, 0);
  now = 200; key('Enter'); assert.equal(sent, 0, 'Enter in a text field is not Send');
  submit.dispatchEvent(new Event('click')); assert.equal(sent, 1);
  assert.equal(key('Escape').defaultPrevented, true); assert.equal(closed, 1);
  back.dispatchEvent(new Event('click')); assert.equal(closed, 2);
});
