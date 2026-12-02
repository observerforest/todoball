import test from 'node:test';
import assert from 'node:assert/strict';
import { writePreviewTasks } from '../src/storage/preview-files.js';

function fixture() {
  const values = new Map();
  return {
    values, failView: false,
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) {
      if (this.failView && key === 'file:TodoBall.txt') throw new Error('quota');
      values.set(key, value);
    },
    removeItem(key) { values.delete(key); },
  };
}

test('new preview storage writes only the new generated-view name', () => {
  const storage = fixture();
  writePreviewTasks(storage, { json: '{"items":[]}', view: 'empty view', expected: null });
  assert.deepEqual([...storage.values.keys()].sort(), ['file:TodoBall.txt', 'file:todos.json']);
  assert.equal(storage.getItem('file:TodoBall.txt'), 'empty view');
});

test('every successful preview save removes only the exact legacy view', () => {
  const storage = fixture(), json = '{"items":[{"id":"a","text":"idea"}]}';
  storage.setItem('file:todos.json', json);
  storage.setItem('file:待办.txt.backup', 'keep backup');
  storage.setItem('file:protocol.json', 'keep protocol');
  for (const view of ['first generated view', 'second generated view']) {
    storage.setItem('file:待办.txt', 'legacy view created by an old app');
    writePreviewTasks(storage, { json, view, expected: json });
    assert.equal(storage.getItem('file:TodoBall.txt'), view);
    assert.equal(storage.getItem('file:待办.txt'), null);
    assert.equal(storage.getItem('file:todos.json'), json);
    assert.equal(storage.getItem('file:待办.txt.backup'), 'keep backup');
    assert.equal(storage.getItem('file:protocol.json'), 'keep protocol');
  }
});

test('failed new-view write or stale task data keeps the old view', () => {
  const storage = fixture();
  storage.setItem('file:待办.txt', 'keep legacy view');
  storage.failView = true;
  assert.throws(() => writePreviewTasks(storage, { json: '{}', view: 'new', expected: null }), /quota/);
  assert.equal(storage.getItem('file:待办.txt'), 'keep legacy view');
  assert.throws(() => writePreviewTasks(storage, { json: '{}', view: 'new', expected: null }), /data_conflict/);
  assert.equal(storage.getItem('file:待办.txt'), 'keep legacy view');
});

test('preview write command rejects a matching future snapshot without changing either file', () => {
  const storage = fixture(), future = '{"version":9,"records":{}}';
  storage.setItem('file:todos.json', future);
  storage.setItem('file:TodoBall.txt', 'keep');
  assert.throws(() => writePreviewTasks(storage, { json: '{"version":1,"items":[]}', view: '', expected: future }), /task_schema_newer/);
  assert.equal(storage.getItem('file:todos.json'), future);
  assert.equal(storage.getItem('file:TodoBall.txt'), 'keep');
});
