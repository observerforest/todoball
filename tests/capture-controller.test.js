import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuickCapture } from '../src/capture/controller.js';

function fixture(t, { fail = false } = {}) {
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  function element() { return { value: '', handlers: {}, classList: { toggle() {} }, setAttribute() {},
    addEventListener(type, fn) { this.handlers[type] = fn; }, focus() { document.activeElement = this; }, setSelectionRange() {} }; }
  const elements = Object.fromEntries(['form', 'input', '.capture-save', '.capture-discard', '.capture-close', '.capture-status'].map(key => [key, element()]));
  const root = element(); root.querySelector = selector => elements[selector];
  globalThis.document = { activeElement: elements.input };
  let writes = 0;
  const closeOptions = [];
  createQuickCapture({ root, ready: () => true, save: async () => { writes++; if (fail) throw new Error('Injected write failure'); }, close: options => { closeOptions.push(options); } });
  elements.input.value = 'unsaved thought'; elements.input.handlers.input();
  const key = (key, target = elements.input, extra = {}) => {
    const event = { key, target, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra };
    root.handlers.keydown(event); return event;
  };
  return { elements, root, key, closeOptions, get writes() { return writes; }, get closes() { return closeOptions.length; } };
}
test('Enter on the close button keeps the draft instead of activating save', async t => {
  const f = fixture(t);
  f.key('Enter', f.elements['.capture-close']); await Promise.resolve();
  assert.equal(f.writes, 0); assert.equal(f.closes, 1); assert.equal(f.elements.input.value, 'unsaved thought');
  assert.equal(f.closeOptions[0], undefined, 'dismissal must not signal a saved item');
});
test('input composition Enter and Escape do not save or close, and Tab stays inside the input surface', t => {
  const f = fixture(t);
  f.elements.input.handlers.compositionstart();
  assert.equal(f.key('Enter').prevented, false, 'the IME must still receive its candidate confirmation'); f.key('Escape');
  assert.equal(f.writes, 0); assert.equal(f.closes, 0);
  f.elements.input.handlers.compositionend(); f.key('Enter', f.elements.input, { keyCode: 229 });
  assert.equal(f.writes, 0);
  document.activeElement = f.elements['.capture-close'];
  assert.equal(f.key('Tab', document.activeElement).prevented, true);
  assert.equal(document.activeElement, f.elements.input);
});
test('implicit form submission after IME compositionend cannot save; an explicit save click can', async t => {
  const f = fixture(t);
  f.elements.input.handlers.compositionstart(); f.elements.input.handlers.compositionend();
  f.elements.form.handlers.submit({ preventDefault() {} });
  await Promise.resolve(); assert.equal(f.writes, 0); assert.equal(f.closes, 0);
  f.elements['.capture-save'].handlers.click();
  await Promise.resolve(); assert.equal(f.writes, 1); assert.equal(f.closes, 1);
  assert.deepEqual(f.closeOptions[0], { saved: true });
});
test('a failed capture save cannot close the input or trigger saved feedback', async t => {
  const f = fixture(t, { fail: true });
  f.key('Enter'); await Promise.resolve();
  assert.equal(f.closes, 0); assert.equal(f.elements.input.value, 'unsaved thought');
});
