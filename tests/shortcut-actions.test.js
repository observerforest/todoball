import test from 'node:test';
import assert from 'node:assert/strict';
import { createShortcuts } from '../src/shortcut/controller.js';

const capturePreference = { storageKey: 'test.capture.preference', defaultShortcut: 'Control+Alt+KeyN' };
const eventFor = code => ({ code, ctrlKey: true, altKey: true });
const toggleEvent = { code: 'KeyT', altKey: true, shiftKey: true };
function fixture(initial = []) {
  const stored = new Map(initial), calls = [], events = {};
  let gate = null, rejectRecording = false;
  const service = createShortcuts({
    capture: capturePreference,
    storage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    listen: async (event, fn) => { (events[event] ||= []).push(fn); },
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (gate) await gate;
      if (command === 'set_shortcut_recording' && rejectRecording) throw new Error('Record failed');
    },
  });
  return { service, stored, calls, events, block(value) { gate = value; }, failRecording(value) { rejectRecording = value; } };
}

test('one manager initializes independent saved shortcuts and one captured listener', async () => {
  const { service, stored, calls, events } = fixture([['test.capture.preference', 'Control+Alt+KeyJ']]);
  await service.initialize(); await service.initialize();
  assert.equal(events['shortcut-recorded'].length, 1);
  assert.deepEqual(calls, [
    { command: 'set_shortcut', args: { shortcut: 'Alt+Shift+KeyT' } },
    { command: 'set_shortcut', args: { shortcut: 'Control+Alt+KeyJ', action: 'capture' } },
  ]);
  assert.equal(service.matches(toggleEvent), true);
  assert.equal(service.capture.matches(eventFor('KeyJ')), true);
  await service.capture.change('Control+Alt+KeyK');
  assert.equal(stored.get('test.capture.preference'), 'Control+Alt+KeyK');
  assert.equal(stored.has('todoball.shortcut.v1'), false);
  assert.equal(service.getState().shortcut, 'Alt+Shift+KeyT');
});

test('duplicate combinations are rejected in both directions before the preview or OS bridge', async () => {
  const { service, calls, stored } = fixture(); await service.initialize();
  const before = calls.length;
  assert.equal(await service.capture.change('Alt+Shift+KeyT'), false);
  assert.equal(service.capture.getState().error, 'shortcutDuplicate');
  assert.equal(await service.change('Control+Alt+KeyN'), false);
  assert.equal(service.getState().error, 'shortcutDuplicate');
  assert.equal(calls.length, before);
  assert.equal(stored.size, 0);
  assert.equal(service.matches(toggleEvent), true);
  assert.equal(service.capture.matches(eventFor('KeyN')), true);
});

test('a saved collision disables only capture without replacing the toggle preference', async () => {
  const { service, calls } = fixture([['test.capture.preference', 'Alt+Shift+KeyT']]);
  await service.initialize();
  assert.equal(calls.length, 1);
  assert.equal(service.matches(toggleEvent), true);
  assert.equal(service.capture.getState().shortcut, null);
  assert.equal(service.capture.getState().error, 'shortcutDuplicate');
  assert.equal(await service.capture.change('Control+Alt+KeyK'), true);
  assert.equal(service.capture.matches(eventFor('KeyK')), true);
});

test('recording is exclusive, suppresses both preview actions and ignores stale recorder cancellation', async () => {
  const { service, calls, events } = fixture(); await service.initialize();
  const captured = [];
  service.onCaptured(value => captured.push(['toggle', value]));
  service.capture.onCaptured(value => captured.push(['capture', value]));
  await service.record(true);
  assert.equal(service.matches(toggleEvent), false);
  assert.equal(service.capture.matches(eventFor('KeyN')), false);
  await service.capture.record(true);
  await service.record(false);
  assert.equal(service.getState().recording, false);
  assert.equal(service.capture.getState().recording, true);
  events['shortcut-recorded'][0]({ payload: 'Control+Alt+KeyK' });
  assert.deepEqual(captured, [['capture', 'Control+Alt+KeyK']]);
  assert.deepEqual(calls.filter(call => call.command === 'set_shortcut_recording').map(call => call.args.recording), [true, true]);
  await service.capture.record(false);
  assert.equal(service.matches(toggleEvent), true);
});

test('rapid recorder handoff serializes native flags so the newest owner stays active', async () => {
  const { service, calls, block } = fixture(); await service.initialize();
  let release; block(new Promise(resolve => { release = resolve; }));
  const first = service.record(true);
  const cancel = service.record(false);
  const latest = service.capture.record(true);
  assert.equal(service.getState().recording, false);
  assert.equal(service.capture.getState().recording, true);
  release(); await Promise.all([first, cancel, latest]);
  assert.deepEqual(calls.filter(call => call.command === 'set_shortcut_recording').map(call => call.args.recording), [true, false, true]);
  assert.equal(service.capture.getState().recording, true);
});

test('cross-action registrations cannot race into the same shortcut', async () => {
  const { service, calls, block } = fixture(); await service.initialize();
  let release; block(new Promise(resolve => { release = resolve; }));
  const changing = service.capture.change('Control+Alt+KeyK');
  assert.equal(service.matches(toggleEvent), false);
  assert.equal(service.getState().pending, true);
  assert.equal(await service.change('Control+Alt+KeyK'), false);
  assert.equal(await service.record(true), false);
  release(); await changing;
  assert.equal(calls.filter(call => call.command === 'set_shortcut').length, 3);
  assert.equal(service.getState().shortcut, 'Alt+Shift+KeyT');
  assert.equal(service.capture.getState().shortcut, 'Control+Alt+KeyK');
});

test('failed final recording flag is visible and a later explicit attempt recovers', async () => {
  const { service, failRecording } = fixture(); await service.initialize();
  failRecording(true);
  const log = console.error; console.error = () => {};
  try { await service.capture.record(true); } finally { console.error = log; }
  assert.equal(service.capture.getState().recording, false);
  assert.equal(service.capture.getState().error, 'shortcutRecordError');
  assert.equal(service.matches(toggleEvent), false, 'unknown native recording state must not activate preview shortcuts');
  failRecording(false);
  await service.capture.record(true); await service.capture.record(false);
  assert.equal(service.matches(toggleEvent), true);
});
