import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindowLayer } from '../src/shell/window-layer.js';

test('restores the saved level and waits for the native acknowledgement before reporting it', async () => {
  let finish;
  const calls = [], saved = [];
  const layer = createWindowLayer({ preview: false, read: () => true, save: value => saved.push(value),
    invoke(command, args) { calls.push([command, args]); return new Promise(resolve => { finish = resolve; }); } });
  const started = layer.initialize();
  assert.deepEqual(layer.snapshot(), { enabled: false, busy: true, message: '' });
  assert.equal(await layer.setEnabled(false), false);
  assert.equal(calls.length, 1);
  finish();
  assert.equal(await started, true);
  assert.deepEqual(layer.snapshot(), { enabled: true, busy: false, message: '' });
  assert.deepEqual(calls, [['set_always_on_top', { enabled: true }]]);
  assert.deepEqual(saved, []);
});

test('failed changes preserve the applied level and never persist the rejected preference', async () => {
  let fail = false;
  const saved = [];
  const layer = createWindowLayer({ preview: false, read: () => false, save: value => saved.push(value),
    async invoke() { if (fail) throw new Error('window error'); } });
  await layer.initialize();
  await layer.setEnabled(true);
  fail = true;
  assert.equal(await layer.setEnabled(false), false);
  assert.deepEqual(layer.snapshot(), { enabled: true, busy: false, message: 'alwaysOnTopError' });
  assert.deepEqual(saved, [true]);
});

test('startup failure is recoverable and does not prevent the rest of app startup', async () => {
  let fail = true;
  const layer = createWindowLayer({ preview: false, read: () => true, save() {},
    async invoke() { if (fail) throw new Error('window error'); } });
  assert.equal(await layer.initialize(), false);
  assert.equal(layer.snapshot().enabled, false);
  fail = false;
  assert.equal(await layer.setEnabled(true), true);
  assert.equal(layer.snapshot().message, '');
});

test('a persistence failure reports the applied level without pretending it was remembered', async () => {
  const layer = createWindowLayer({ preview: false, read: () => false, async invoke() {}, save() { throw new Error('quota'); } });
  await layer.initialize();
  assert.equal(await layer.setEnabled(true), true);
  assert.deepEqual(layer.snapshot(), { enabled: true, busy: false, message: 'alwaysOnTopSaveError' });
});

test('preview remembers the choice without invoking desktop window APIs', async () => {
  let saved;
  const layer = createWindowLayer({ preview: true, read: () => undefined, save: value => { saved = value; }, invoke() { assert.fail('native API used'); } });
  await layer.initialize();
  assert.equal(layer.snapshot().enabled, false);
  await layer.setEnabled(true);
  assert.equal(saved, true);
  await layer.setEnabled(false);
  assert.equal(saved, false);
});
