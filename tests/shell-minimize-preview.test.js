import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreview } from '../src/shell/preview.js';

test('preview hiding removes both card and ball while leaving an explicit restore control', async t => {
  const names = ['document', 'innerWidth', 'innerHeight'];
  const originals = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  t.after(() => { for (const name of names) globalThis[name] = originals[name]; });
  const elements = [];
  function element() {
    const value = {
      style: {}, dataset: {}, handlers: {}, hidden: false, append() {},
      addEventListener(name, callback) { this.handlers[name] = callback; },
      focus() { document.activeElement = this; },
      get clientWidth() { return parseFloat(this.style.width) || 0; },
      get clientHeight() { return parseFloat(this.style.height) || 0; },
    };
    elements.push(value); return value;
  }
  globalThis.document = { body: { classList: { add() {} }, append() {} }, createElement: element };
  globalThis.innerWidth = 800; globalThis.innerHeight = 700;
  let restored = 0, frame;
  const preview = createPreview({ before(value) { frame = value; } }, { onRestore() { restored++; } });
  const control = elements.find(value => value.className === 'preview-restore');
  assert.equal(control.hidden, true);
  await preview.prepare(true); await preview.begin(true); await preview.finish(true);
  await preview.setMinimized(true);
  assert.equal(frame.hidden, true); assert.equal(frame.inert, true);
  assert.equal(control.hidden, false); assert.equal(document.activeElement, control);
  await preview.finish(false, { width: 280, height: 56 });
  await preview.prepare(true); await preview.begin(true); await preview.finish(true);
  assert.equal(frame.hidden, true, 'background sizing must not make the preview window visible');
  control.handlers.click();
  assert.equal(restored, 1);
  await preview.setMinimized(false);
  assert.equal(frame.hidden, false); assert.equal(frame.inert, false);
  assert.equal(control.hidden, true);
});
