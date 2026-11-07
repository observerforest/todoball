import test from 'node:test';
import assert from 'node:assert/strict';
import { createShortcuts } from '../src/shortcut/controller.js';
import { DEFAULT_SHORTCUT, normalizeShortcut, shortcutFromEvent } from '../src/shortcut/model.js';

function fixture(saved = null) {
  const stored = new Map(saved ? [['floattodo.shortcut.v1', saved]] : []);
  const calls = [];
  const events = {};
  let fail = false;
  let wait = null;
  const service = createShortcuts({
    storage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    listen: async (name, callback) => { events[name] = callback; },
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (command === 'set_shortcut') {
        if (fail) throw new Error('Conflict');
        if (wait) await wait;
      }
    },
  });
  return { service, stored, calls, events, fail: () => { fail = true; }, block: promise => { wait = promise; } };
}

test('physical keys normalize across native modifier order and keyboard layout text', () => {
  assert.equal(normalizeShortcut('shift+alt+KeyT'), DEFAULT_SHORTCUT);
  assert.equal(shortcutFromEvent({ code: 'KeyK', key: '˚', ctrlKey: true, altKey: true }), 'Control+Alt+KeyK');
  assert.equal(normalizeShortcut('Shift+KeyT'), null);
  assert.equal(normalizeShortcut('KeyT'), null);
  assert.equal(normalizeShortcut('Control+Alt+KeyT+KeyK'), null);
  assert.equal(shortcutFromEvent({ code: 'KeyT', altKey: true, shiftKey: true, repeat: true }), null);
});

test('saved shortcut restores; changing replaces browser matching and remembers the new choice', async () => {
  const { service, stored } = fixture('Control+Alt+KeyK');
  await service.initialize();
  assert.equal(service.getState().shortcut, 'Control+Alt+KeyK');
  assert.equal(service.matches({ code: 'KeyK', ctrlKey: true, altKey: true }), true);
  await service.change(DEFAULT_SHORTCUT);
  assert.equal(service.matches({ code: 'KeyK', ctrlKey: true, altKey: true }), false);
  assert.equal(service.matches({ code: 'KeyT', altKey: true, shiftKey: true }), true);
  assert.equal(service.matches({ code: 'KeyT', altKey: true, shiftKey: true, ctrlKey: true }), false);
  assert.equal(stored.get('floattodo.shortcut.v1'), DEFAULT_SHORTCUT);
});

test('registration conflict preserves the working shortcut and saved preference', async () => {
  const { service, stored, fail } = fixture(DEFAULT_SHORTCUT);
  await service.initialize();
  fail();
  const original = console.error;
  console.error = () => {};
  try { assert.equal(await service.change('Control+Alt+KeyK'), false); }
  finally { console.error = original; }
  assert.equal(service.getState().shortcut, DEFAULT_SHORTCUT);
  assert.equal(service.getState().error, 'shortcutUnavailable');
  assert.equal(stored.get('floattodo.shortcut.v1'), DEFAULT_SHORTCUT);
});

test('startup conflict leaves the app able to recover with no falsely active shortcut', async () => {
  const { service, fail } = fixture();
  fail();
  const original = console.error;
  console.error = () => {};
  try { await service.initialize(); } finally { console.error = original; }
  assert.equal(service.getState().shortcut, null);
  assert.equal(service.getState().pending, false);
  assert.equal(service.getState().error, 'shortcutInactive');
});

test('recording suppresses normal activation and can capture the existing native shortcut', async () => {
  const { service, events } = fixture();
  await service.initialize();
  let captured = null;
  service.onCaptured(value => { captured = value; });
  await service.record(true);
  assert.equal(service.matches({ code: 'KeyT', altKey: true, shiftKey: true }), false);
  events['shortcut-recorded']({ payload: 'shift+alt+KeyT' });
  assert.equal(captured, 'shift+alt+KeyT');
  await service.record(false);
  assert.equal(service.matches({ code: 'KeyT', altKey: true, shiftKey: true }), true);
});

test('concurrent changes are ignored until registration finishes', async () => {
  const { service, calls, block } = fixture();
  await service.initialize();
  let release;
  block(new Promise(resolve => { release = resolve; }));
  const changing = service.change('Control+Alt+KeyK');
  assert.equal(service.getState().pending, true);
  assert.equal(await service.change('Control+Alt+KeyL'), false);
  release();
  await changing;
  assert.equal(calls.filter(call => call.command === 'set_shortcut').length, 2);
  assert.equal(service.getState().shortcut, 'Control+Alt+KeyK');
});
