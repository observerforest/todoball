import test from 'node:test';
import assert from 'node:assert/strict';
import { newItem, touch } from '../src/core.js';
import { createTaskRepository } from '../src/storage/task-repository.js';
import { createCompletion } from '../src/todo/completion.js';

for (const concurrent of [{ text: 'Agent updated' }, { status: 'cancelled' }, { deleted: true }]) {
  test(`delayed completion preserves a disk-only update: ${Object.keys(concurrent)[0]}`, async () => {
    const now = Date.now(), original = newItem({ text: 'Review fixture' }, now - 1000);
    let data = { items: [structuredClone(original)] }, raw = JSON.stringify(data), callback;
    const repository = createTaskRepository({ getData: () => data, setData: next => { data = next; }, invoke: async (command, args) => {
      if (command === 'read_text') return raw;
      if (args.expected !== raw) throw new Error('data_conflict'); raw = args.json;
    } });
    const completion = createCompletion({
      find: id => data.items.find(item => item.id === id),
      patch: (...args) => repository.patchIf(...args), render() {}, schedule(fn) { callback = fn; },
    });
    completion.complete(original.id);
    raw = JSON.stringify({ items: [touch(structuredClone(original), concurrent, now - 500)] });
    await callback(); await repository.flush();
    const actual = JSON.parse(raw).items[0];
    for (const [key, value] of Object.entries(concurrent)) assert.equal(actual[key], value);
    assert.equal(actual.status, concurrent.status || (concurrent.deleted ? 'todo' : 'done'));
    assert.equal(completion.active.size, 0);
  });
}
