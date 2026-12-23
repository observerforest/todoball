import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoticeReader } from '../src/about/reader.js';
import { getLanguage, setLanguage } from '../src/i18n/index.js';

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

function desktop(t, invoke, records = new Map()) {
  const originalLanguage = getLanguage();
  const globals = {
    __TAURI__: { core: { invoke } },
    localStorage: {
      getItem: key => records.get(key) ?? null,
      setItem(key, value) { if (key !== 'todoball.language.v1') records.set(key, value); },
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (name === 'localStorage') setLanguage(originalLanguage);
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  setLanguage('en');
  const ui = fixture(t);
  return {
    ...ui, records,
    open: id => ui.reader.open(id, ui.trigger),
    text: () => ui.body.children.map(node => node.textContent).join('\n'),
    alert: () => ui.body.children.find(node => node.attributes.role === 'alert')?.textContent,
  };
}

const newer = {
  version: '2026-12-09', important: true, title: 'Sample', summary: '<img src="sample"> & text',
  sections: [{ title: 'Section', paragraphs: ['Sample content'] }, { title: 'List', items: ['Sample item'] }],
};
const settled = () => new Promise(resolve => setImmediate(resolve));

test('only opening an eligible notice makes one request, shared across repeated clicks', async t => {
  const calls = [], { resolve, promise } = Promise.withResolvers();
  const ui = desktop(t, (...args) => { calls.push(args); return promise; });
  ui.reader.refresh();
  for (const id of ['updates', 'license', 'unknown', 'constructor']) ui.open(id);
  assert.equal(calls.length, 0);
  ui.open('privacy');
  ui.reader.refresh();
  ui.open('privacy');
  await settled();
  assert.deepEqual(calls, [['get_legal_notice', { document: 'privacy', language: 'en' }]]);
  assert.match(ui.text(), /2026-12-08/);
  resolve(newer);
  await settled();
  assert.ok(ui.alert());
  assert.ok(ui.text().includes(newer.summary), 'remote markup remains plain text');
  assert.deepEqual([...ui.records.keys()], ['todoball.legal.v1:privacy:en']);
  assert.deepEqual(JSON.parse(ui.records.values().next().value), { document: newer, seenVersion: newer.version });
  let clipboard;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { clipboard = text; } } } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'navigator', previous) : delete globalThis.navigator);
  ui.copy.dispatchEvent(new Event('click'));
  await settled();
  assert.match(clipboard, /2026-12-09[\s\S]*Sample content[\s\S]*Sample item/);
  assert.doesNotMatch(clipboard, /December 8, 2026/);
  ui.back.dispatchEvent(new Event('click'));
  ui.open('privacy');
  await settled();
  assert.equal(calls.length, 2);
  assert.equal(ui.alert(), undefined);
});

test('an old reply cannot replace a different notice or mark an unseen important change as read', async t => {
  const first = Promise.withResolvers(), last = Promise.withResolvers();
  const ui = desktop(t, (_, { document }) => document === 'privacy' ? first.promise : last.promise);
  ui.open('privacy');
  ui.open('terms');
  first.resolve(newer);
  await settled();
  assert.doesNotMatch(ui.text(), /Sample content/);
  ui.back.dispatchEvent(new Event('click'));
  last.resolve(newer);
  await settled();
  assert.equal(ui.records.size, 0);
  ui.open('terms');
  await settled();
  assert.ok(ui.alert());
});

test('offline opens show the cached date or bundled date, with damaged cache and rollback protection', async t => {
  const key = 'todoball.legal.v1:rights:en';
  let reply;
  const ui = desktop(t, async () => { if (!reply) throw new Error('offline'); return reply; }, new Map([[key, '{broken']]));
  ui.open('rights');
  await settled();
  assert.match(ui.text(), /2026-12-08/);
  reply = { ...newer, important: false };
  ui.open('rights');
  await settled();
  assert.equal(ui.alert(), undefined);
  assert.match(ui.text(), /Sample content/);
  const saved = ui.records.get(key);
  for (reply of [null, { ...newer, version: '2026-12-08' }, { ...newer, version: '2026-12-32' }, { ...newer, version: '2026-12-10', sections: [] }]) {
    ui.open('rights');
    await settled();
    assert.match(ui.text(), /2026-12-09[\s\S]*Sample content/);
    assert.equal(ui.alert(), undefined);
    assert.equal(ui.records.get(key), saved);
  }
  ui.open('services');
  await settled();
  assert.doesNotMatch(ui.text(), /Sample content/);
});

test('a new session uses the matching offline copy and never treats a locale change as a fresh click', async t => {
  const calls = [];
  const ui = desktop(t, async (_, args) => { calls.push(args); throw new Error('offline'); }, new Map([
    ['todoball.legal.v1:terms:zh', JSON.stringify({ document: newer, seenVersion: newer.version })],
  ]));
  ui.open('terms');
  assert.doesNotMatch(ui.text(), /Sample content/);
  setLanguage('zh');
  ui.reader.refresh();
  await settled();
  assert.match(ui.text(), /Sample content/);
  assert.equal(ui.alert(), undefined);
  ui.open('terms');
  await settled();
  assert.deepEqual(calls, [{ document: 'terms', language: 'en' }, { document: 'terms', language: 'zh' }]);
});

test('blocked local storage leaves the current notice usable and suppresses repeat alerts in memory', async t => {
  const ui = desktop(t, async () => newer);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('unavailable'); } });
  ui.open('terms');
  await settled();
  assert.ok(ui.alert());
  ui.open('terms');
  await settled();
  assert.equal(ui.alert(), undefined);
  assert.match(ui.text(), /Sample content/);
});

test('an important notice stays visible when a fast response confirms an unseen cached version', async t => {
  const key = 'todoball.legal.v1:privacy:en';
  const ui = desktop(t, async () => newer, new Map([
    [key, JSON.stringify({ document: newer, seenVersion: '2026-12-08' })],
  ]));
  ui.open('privacy');
  assert.ok(ui.alert());
  await settled();
  assert.ok(ui.alert());
  assert.equal(JSON.parse(ui.records.get(key)).seenVersion, newer.version);
  ui.open('privacy');
  await settled();
  assert.equal(ui.alert(), undefined);
});

test('each later important version prompts once, and intervening wording edits do not prompt', async t => {
  let reply = newer;
  const ui = desktop(t, async () => reply);
  for (const [version, important, alert] of [
    ['2026-12-09', true, true], ['2026-12-09', true, false], ['2026-12-10', false, false],
    ['2026-12-11', true, true], ['2026-12-11', true, false],
  ]) {
    reply = { ...newer, version, important };
    ui.open('services');
    await settled();
    assert.equal(Boolean(ui.alert()), alert);
    assert.ok(ui.text().includes(version));
  }
});

test('important content arriving while the ball is collapsed stays unread until shown', async t => {
  const key = 'todoball.legal.v1:privacy:en';
  const ui = desktop(t, async () => newer);
  let hidden = false;
  ui.panel.closest = () => hidden ? {} : null;
  ui.open('privacy');
  hidden = true;
  await settled();
  const cache = JSON.parse(ui.records.get(key));
  assert.equal(cache.document.version, newer.version);
  assert.equal(cache.seenVersion, '2026-12-08');
  hidden = false;
  ui.reader.focus();
  assert.ok(ui.alert());
  assert.equal(JSON.parse(ui.records.get(key)).seenVersion, newer.version);
});
