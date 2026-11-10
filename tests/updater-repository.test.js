import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskRepository } from '../src/storage/task-repository.js';
import { prepareUpdateStorage } from '../src/updater/storage-guard.js';
import { emptyData, newItem } from '../src/core.js';

test('an in-flight task transaction failure rejects update preparation even when a later queued operation succeeds', async () => {
  let data = emptyData(); data.items.push(newItem({ text: 'Fake item', tag: 'test' }));
  let disk = JSON.stringify(data), rejectWrite, entered;
  const writing = new Promise(resolve => { entered = resolve; });
  let firstWrite = true;
  const repository = createTaskRepository({
    getData: () => data, setData: next => { data = next; },
    invoke: async (command, args) => {
      if (command === 'read_text') return disk;
      if (firstWrite) {
        firstWrite = false; entered();
        await new Promise((_, reject) => { rejectWrite = reject; });
      }
      disk = args.json;
    },
  });
  const failedPatch = repository.patchIf(data.items[0].id, { status: 'todo' }, { status: 'pending' });
  const expectedFailure = assert.rejects(failedPatch, /disk full/);
  await writing;
  const later = repository.patchIf(data.items[0].id, { status: 'todo' }, { text: 'A different successful edit' });
  let timerSaved = false;
  const preparing = prepareUpdateStorage({ blocker: () => '', hasPending: repository.hasPending,
    flush: () => repository.drainForUpdate(), persistTimers: () => { timerSaved = true; } });
  const expectedGateFailure = assert.rejects(preparing, /disk full/);
  rejectWrite(Error('disk full'));
  await expectedFailure; await later; await expectedGateFailure;
  assert.equal(timerSaved, false); assert.equal(repository.hasPending(), false);
});

test('update drain acknowledges successful task transactions and ordinary saves', async () => {
  let data = emptyData(), disk = null;
  const repository = createTaskRepository({ getData: () => data, setData: next => { data = next; },
    invoke: async (command, args) => { if (command === 'read_text') return disk; disk = args.json; } });
  const item = newItem({ text: 'Fixture only', tag: 'test' });
  const saving = repository.add(item);
  await repository.drainForUpdate(); await saving;
  assert.equal(JSON.parse(disk).items[0].text, item.text);
  assert.equal(repository.hasPending(), false);
});
