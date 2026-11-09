import test from 'node:test';
import assert from 'node:assert/strict';
import { isReminderReceipt, taskForReminderReceipt } from '../src/reminders/receipt.js';
import { createReminderBridge } from '../src/reminders/bridge.js';

const item = { id: 'task', text: 'Example task', status: 'todo', remindAt: 100, notified: false };
const receipt = { id: 'task', at: 100 };

test('only the current active alarm accepts a delivery receipt', () => {
  assert.equal(taskForReminderReceipt([item], receipt), item);
  const pending = { ...item, status: 'pending' };
  assert.equal(taskForReminderReceipt([pending], receipt), pending);
  for (const changes of [{ remindAt: 200 }, { remindAt: null }, { deleted: true },
    { status: 'done' }, { status: 'cancelled' }, { notified: true }]) {
    assert.equal(taskForReminderReceipt([{ ...item, ...changes }], receipt), undefined);
  }
  assert.equal(taskForReminderReceipt([], receipt), undefined);
});

test('legacy IDs and malformed payloads cannot acknowledge unrelated alarms', () => {
  for (const payload of ['task', null, {}, { id: 'task' }, { id: '', at: 100 },
    { id: 'task', at: '100' }, { id: 'task', at: NaN }, { id: 'task', at: Infinity }]) {
    assert.equal(isReminderReceipt(payload), false);
    assert.equal(taskForReminderReceipt([item], payload), undefined);
  }
  assert.equal(isReminderReceipt({ id: 'countdown:one', at: 100 }), true);
});

test('pending snapshots serialize and a cancellation supersedes queued edits', async () => {
  let release;
  const calls = [];
  const bridge = createReminderBridge({ invoke: async (command, { list }) => {
    assert.equal(command, 'set_reminders');
    calls.push(list);
    if (calls.length === 1) await new Promise(resolve => { release = resolve; });
  }, onError: assert.fail });
  const first = bridge.replace([{ id: 'task', at: 100 }]);
  await Promise.resolve();
  bridge.replace([{ id: 'task', at: 200 }]);
  const cancelled = bridge.replace([]);
  assert.equal(calls.length, 1);
  release();
  await Promise.all([first, cancelled]);
  assert.deepEqual(calls, [[{ id: 'task', at: 100 }], []]);
  await bridge.replace([]);
  assert.equal(calls.length, 2);
});

test('failed handoffs can recover on the next refresh without caching success', async () => {
  const errors = [];
  let calls = 0;
  const bridge = createReminderBridge({ invoke: async () => {
    if (++calls === 1) throw new Error('Unavailable');
  }, onError: error => errors.push(error.message) });
  const list = [{ id: 'task', at: 100 }];
  await bridge.replace(list);
  await bridge.replace(list);
  await bridge.replace(list);
  assert.deepEqual(errors, ['Unavailable']);
  assert.equal(calls, 2);
});
