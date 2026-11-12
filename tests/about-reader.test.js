import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoticeReader } from '../src/about/reader.js';

function fixture(context) {
  const previousDocument = globalThis.document;
  const element = () => Object.assign(new EventTarget(), {
    children: [], attributes: {}, scrollTop: 0,
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    focus(options) { document.activeElement = this; this.focusOptions = options; },
  });
  const host = element(), settings = element(), trigger = element(), panel = element();
  const controls = Object.fromEntries(['h2', '.about-reader-body', '.about-back', '.about-copy', '[role="status"]'].map(selector => [selector, element()]));
  const body = controls['.about-reader-body'];
  let scrollOffset = 0;
  // A display:none ancestor removes the layout box: scroll writes are ignored,
  // but the old offset can reappear when that same element becomes visible.
  Object.defineProperty(body, 'scrollTop', {
    get: () => panel.hidden ? 0 : scrollOffset,
    set: value => { if (!panel.hidden) scrollOffset = value; },
  });
  panel.querySelector = selector => controls[selector];
  globalThis.document = { activeElement: null, createElement: tag => tag === 'section' ? panel : element() };
  context.after(() => { globalThis.document = previousDocument; });
  const reader = createNoticeReader({ host, settings });
  return { reader, panel, body, settings, trigger, back: controls['.about-back'], copy: controls['.about-copy'], status: controls['[role="status"]'] };
}

test('opening another notice or reopening the same notice starts at the top after its hidden state', t => {
  const { reader, panel, body, settings, trigger, back } = fixture(t);
  settings.scrollTop = 410;
  reader.open('privacy', trigger);
  for (const id of ['services', 'services', 'license', 'privacy']) {
    body.scrollTop = 640;
    back.dispatchEvent(new Event('click'));
    assert.equal(panel.hidden, true);
    assert.equal(document.activeElement, trigger);
    assert.deepEqual(trigger.focusOptions, { preventScroll: true });
    reader.open(id, trigger);
    assert.equal(panel.hidden, false);
    assert.equal(body.scrollTop, 0, `${id} must not inherit the previous reading position`);
    assert.equal(settings.scrollTop, 410, 'the underlying settings page keeps its position');
  }
});

test('copy confirmation clears after two seconds and a later copy gets its own full lifetime', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async () => {} } } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'navigator', previous) : delete globalThis.navigator);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { reader, copy, status, trigger } = fixture(t);
  const click = async () => { copy.dispatchEvent(new Event('click')); await Promise.resolve(); await Promise.resolve(); };
  reader.open('privacy', trigger);
  await click();
  assert.ok(status.textContent);
  t.mock.timers.tick(1500);
  await click();
  t.mock.timers.tick(500);
  assert.ok(status.textContent, 'the first timer must not erase the newer confirmation');
  t.mock.timers.tick(1500);
  assert.equal(status.textContent, '');
});

test('refreshing or returning focus within the current notice does not reset its reading position', t => {
  const { reader, body, trigger } = fixture(t);
  reader.open('privacy', trigger);
  body.scrollTop = 320;
  reader.refresh();
  assert.equal(body.scrollTop, 320);
  assert.equal(reader.focus(), true);
  assert.equal(body.scrollTop, 320);
  reader.open('unknown-notice', trigger);
  assert.equal(body.scrollTop, 320);
});
