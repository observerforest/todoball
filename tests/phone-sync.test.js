import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneSync } from '../src/phone/sync.js';

const status = (changes = {}) => ({ supported: true, authorization: 'authorized', enabled: true, calendars: [], sources: [], pendingIds: [], managedReminders: [{ id: 'one', at: 9000 }], ...changes });
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('startup reads status without permission prompts; preview never calls native APIs', async () => {
  const calls = [];
  const invoke = async command => { calls.push(command); return status(); };
  const preview = createPhoneSync({ invoke, preview: true });
  await preview.initialize(); await preview.connect(); await preview.sync();
  assert.deepEqual(calls, []);
  const native = createPhoneSync({ invoke, preview: false });
  await native.initialize();
  assert.deepEqual(calls, ['apple_reminders_status']);
});

test('an optional native exception or malformed status cannot interrupt app startup observers', async () => {
  const sync = createPhoneSync({ preview: false, invoke: async () => ({ supported: true, authorization: null, calendars: null, sources: null, managedReminders: null, pendingIds: null, error: 'native_error' }) });
  let observed = 0;
  sync.subscribe(state => { state.calendars.map(item => item.title); observed++; });
  await sync.initialize();
  assert.equal(sync.snapshot().authorization, 'unavailable');
  assert.deepEqual(sync.snapshot().managedReminders, []);
  assert.equal(sync.snapshot().error, 'native_error');
  assert.equal(observed, 2);
});

test('only the exact successfully mirrored alarm suppresses the desktop alert; sync failure restores fallback', async () => {
  const sync = createPhoneSync({ preview: false, invoke: async command => {
    if (command === 'apple_reminders_sync') throw new Error('store unavailable');
    return status();
  } });
  await sync.initialize(); sync.setDataReady(true);
  assert.equal(sync.manages({ id: 'one', remindAt: 9000 }), true);
  assert.equal(sync.manages({ id: 'one', remindAt: 10000 }), false);
  await sync.sync();
  assert.equal(sync.manages({ id: 'one', remindAt: 9000 }), false);
  assert.equal(sync.snapshot().error, 'unavailable');
});

test('sync waits for task load, serializes work and coalesces changes into one follow-up', async () => {
  let release, active = 0, maxActive = 0;
  const calls = [];
  const sync = createPhoneSync({ preview: false, invoke: async command => {
    calls.push(command); active++; maxActive = Math.max(maxActive, active);
    if (command === 'apple_reminders_sync' && calls.filter(x => x === command).length === 1) await new Promise(resolve => { release = resolve; });
    active--; return status();
  } });
  await sync.initialize(); await sync.sync();
  assert.deepEqual(calls, ['apple_reminders_status']);
  sync.setDataReady(true); await nextTurn();
  for (let i = 0; i < 8; i++) void sync.sync();
  release(); await nextTurn(); await nextTurn();
  assert.equal(calls.filter(x => x === 'apple_reminders_sync').length, 2);
  assert.equal(maxActive, 1);
});

test('pause stops queued writes but retains exact alarm delegation; edited times fall back locally', async () => {
  let release;
  const calls = [];
  const sync = createPhoneSync({ preview: false, invoke: async command => {
    calls.push(command);
    if (command === 'apple_reminders_sync') await new Promise(resolve => { release = resolve; });
    return status({ enabled: command !== 'apple_reminders_pause' });
  } });
  await sync.initialize(); sync.setDataReady(true);
  const pending = sync.sync(); await nextTurn();
  const paused = sync.pause(); void sync.sync();
  release(); await Promise.all([pending, paused]);
  assert.equal(calls.filter(x => x === 'apple_reminders_sync').length, 1);
  assert.equal(sync.manages({ id: 'one', remindAt: 9000 }), true);
  assert.equal(sync.manages({ id: 'one', remindAt: 10000 }), false);
});
