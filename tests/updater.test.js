import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdater } from '../src/updater/controller.js';
import { prepareUpdateStorage, updateBlocker, hasActiveTimers } from '../src/updater/storage-guard.js';

function fixture(overrides = {}) {
  const calls = [], callbacks = [];
  let enabled = true;
  const controller = createUpdater({
    available: true, readEnabled: () => enabled, saveEnabled: value => { enabled = value; },
    schedule: (fn, delay) => { callbacks.push({ fn, delay }); },
    native: {
      check: async () => { calls.push('check'); return { version: '0.6.0', notes: 'Example notes' }; },
      download: async () => { calls.push('download'); }, install: async () => { calls.push('install'); },
      restart: async () => { calls.push('restart'); }, ...overrides.native,
    },
    blocker: () => '', activeTimers: () => false,
    prepare: async () => { calls.push('save'); }, lock: value => calls.push(`lock:${value}`),
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== 'native')),
  });
  return { controller, calls, callbacks };
}

test('startup schedules only one delayed check; off means no request, including off during delay', async () => {
  const a = fixture({ readEnabled: () => false });
  a.controller.start(); a.controller.start();
  assert.equal(a.callbacks.length, 0); assert.deepEqual(a.calls, []);
  const b = fixture(); b.controller.start(); b.controller.start();
  assert.equal(b.callbacks.length, 1); assert.equal(b.callbacks[0].delay, 30_000);
  b.controller.setEnabled(false); await b.callbacks[0].fn(); assert.deepEqual(b.calls, []);
  b.controller.setEnabled(true); assert.equal(b.callbacks.length, 1);
});

test('automatic offline errors are silent; manual checks show a localized error key', async () => {
  const { controller } = fixture({ native: { check: async () => { throw Error('offline'); } } });
  await controller.check(false); assert.equal(controller.snapshot().message, '');
  await controller.check(true); assert.equal(controller.snapshot().message, 'checkFailed');
});

test('checking exposes a version without downloading or popping a confirmation', async () => {
  const { controller, calls } = fixture();
  await controller.check(); assert.equal(controller.snapshot().update.version, '0.6.0');
  assert.equal(controller.snapshot().phase, 'idle'); assert.deepEqual(calls, ['check']);
});

test('running or paused timers require explicit confirmation before any download or install', async () => {
  assert.equal(hasActiveTimers({ stopwatch: { status: 'paused' } }), true);
  assert.equal(hasActiveTimers({ countdown: { status: 'running' } }), true);
  assert.equal(hasActiveTimers({ stopwatch: { status: 'idle' }, countdown: { status: 'finished' } }), false);
  const { controller, calls } = fixture({ activeTimers: () => true });
  await controller.check(); await controller.install();
  assert.equal(controller.snapshot().phase, 'confirm'); assert.deepEqual(calls, ['check']);
  controller.cancel(); assert.equal(controller.snapshot().phase, 'idle');
  await controller.install(); await controller.install(true);
  assert.deepEqual(calls, ['check', 'lock:true', 'save', 'download', 'save', 'install', 'restart', 'lock:false']);
});

test('a signature failure stops installation and restart and releases the lock', async () => {
  const { controller, calls } = fixture({ native: { download: async () => { throw Error('invalid signature'); } } });
  await controller.check(); await controller.install();
  assert.equal(controller.snapshot().message, 'updateFailed');
  assert.equal(calls.includes('install'), false); assert.equal(calls.includes('restart'), false);
  assert.equal(calls.at(-1), 'lock:false');
});

test('unsaved capture text, protocol conflicts and pending saves block updates without discarding drafts', async () => {
  for (const value of [
    { capture: { draft: 'idea', pending: false } }, { capture: { pending: true } },
    { protocol: { dirty: true } }, { protocol: { latest: {} } }, { protocol: { saving: true } },
    { inputText: 'unsubmitted idea' }, { editorOpen: true }, { importing: true },
  ]) assert.equal(updateBlocker(value), 'saveFirst');
  assert.equal(updateBlocker({}), '');
  const { controller, calls } = fixture({ blocker: () => 'saveFirst' });
  await controller.check(); await controller.install();
  assert.deepEqual(calls, ['check']); assert.equal(controller.snapshot().message, 'saveFirst');
});

test('a failed save or new draft after download prevents install', async () => {
  let saves = 0;
  const { controller, calls } = fixture({ prepare: async () => { if (++saves === 2) throw Error('disk full'); } });
  await controller.check(); await controller.install();
  assert.equal(calls.includes('download'), true); assert.equal(calls.includes('install'), false);
  assert.equal(controller.snapshot().message, 'saveFailed');
});

test('overlapping clicks cannot duplicate downloads, installs or checks', async () => {
  let release;
  const { controller, calls } = fixture({ native: { download: () => new Promise(resolve => { release = resolve; }) } });
  await controller.check(); const work = controller.install();
  await new Promise(resolve => setImmediate(resolve));
  await controller.install(); await controller.check(); release(); await work;
  assert.equal(calls.filter(call => call === 'install').length, 1);
  assert.equal(calls.filter(call => call === 'check').length, 1);
});

test('restart failure offers only restart, never automatically reinstalls', async () => {
  const { controller, calls } = fixture({ native: { restart: async () => { calls.push('restart'); throw Error('restart denied'); } } });
  await controller.check(); await controller.install();
  assert.equal(controller.snapshot().phase, 'restartRequired');
  await controller.install(); await controller.check(); await controller.restart();
  assert.equal(calls.filter(call => call === 'install').length, 1);
  assert.equal(calls.filter(call => call === 'restart').length, 2);
});

test('storage gate fails closed on failed acknowledgement, remaining writes or timer persistence', async () => {
  for (const options of [
    { flush: async () => { throw Error('disk full'); } },
    { hasPending: () => true }, { persistTimers: () => { throw Error('quota'); } },
    { blocker: () => 'saveFirst' },
  ]) await assert.rejects(prepareUpdateStorage({
    flush: async () => {}, hasPending: () => false, persistTimers: () => {}, blocker: () => '', ...options,
  }));
  let saved = false;
  await prepareUpdateStorage({ flush: async () => {}, hasPending: () => false, blocker: () => '', persistTimers: () => { saved = true; } });
  assert.equal(saved, true);
});

test('browser preview never checks or installs through the native bridge', async () => {
  const { controller, calls, callbacks } = fixture({ available: false });
  controller.start(); await controller.check(); await controller.install();
  assert.deepEqual(calls, []); assert.equal(callbacks.length, 0);
  assert.equal(controller.snapshot().message, 'desktopOnly');
});

test('a failed check or install discards stale metadata so retry starts with a fresh native candidate', async () => {
  let fail = false;
  const { controller, calls } = fixture({ native: {
    check: async () => { if (fail) throw Error('offline'); return { version: '0.6.0' }; },
    download: async () => { throw Error('signature'); },
  } });
  await controller.check(); fail = true; await controller.check();
  assert.equal(controller.snapshot().update, null);
  fail = false; await controller.check(); await controller.install();
  assert.equal(controller.snapshot().update, null);
  await controller.install(); assert.equal(calls.includes('install'), false);
});
