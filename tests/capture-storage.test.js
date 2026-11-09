import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, newItem } from '../src/core.js';
import { createTaskRepository } from '../src/storage/task-repository.js';

function fixture() {
  let data = emptyData(), disk = JSON.stringify(data), intercept = async () => {};
  const repository = createTaskRepository({
    getData: () => data, setData: value => { data = value; }, wait: async () => {},
    invoke: async (command, args) => {
      if (command === 'read_text') return disk;
      await intercept(args);
      if (args.expected !== disk) throw new Error('data_conflict');
      disk = args.json;
    },
  });
  return { repository, get data() { return data; }, get disk() { return JSON.parse(disk); },
    set disk(value) { disk = JSON.stringify(value); }, set intercept(value) { intercept = value; } };
}
test('quick capture is acknowledged only after storage succeeds and merges a concurrent Agent addition', async () => {
  const f = fixture(), captured = newItem({ text: 'capture' }), agent = newItem({ text: 'agent' });
  let raced = false;
  f.intercept = async () => { if (!raced) { raced = true; f.disk = { items: [agent] }; } };
  await f.repository.add(captured);
  assert.deepEqual(new Set(f.disk.items.map(x => x.id)), new Set([captured.id, agent.id]));
  assert.equal(f.data.items.length, 2);
});
test('a failed quick capture does not enter the ordinary save queue and retry keeps the same identity', async () => {
  const f = fixture(), captured = newItem({ text: 'keep the draft' });
  f.intercept = async () => { throw new Error('disk_unavailable'); };
  await assert.rejects(f.repository.add(captured), /disk_unavailable/);
  assert.equal(f.data.items.length, 0); assert.equal(f.repository.hasPending(), false);
  f.intercept = async () => {};
  await f.repository.add(captured); await f.repository.add(captured);
  assert.equal(f.disk.items.length, 1);
});
test('retry after a lost write acknowledgement does not duplicate or undo a later task change', async () => {
  const f = fixture(), captured = newItem({ text: 'already written' });
  f.intercept = async args => { f.disk = JSON.parse(args.json); throw new Error('ack_lost'); };
  await assert.rejects(f.repository.add(captured), /ack_lost/);
  f.disk = { items: [{ ...captured, status: 'done', updatedAt: captured.updatedAt + 1 }] };
  f.intercept = async () => {};
  await f.repository.add(captured);
  assert.equal(f.disk.items.length, 1); assert.equal(f.data.items[0].status, 'done');
});
