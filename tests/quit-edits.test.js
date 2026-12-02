import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, newItem, touch } from '../src/core.js';
import { createTaskRepository } from '../src/storage/task-repository.js';
import { createCompletion } from '../src/todo/completion.js';
import { createCaptureSession } from '../src/capture/session.js';
import { createProtocolEditor } from '../src/protocol/editor-state.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture() {
  let data = { ...emptyData(), items: [newItem({ text: 'Synthetic task' })] };
  let raw = JSON.stringify(data), beforeWrite = () => {};
  const repo = createTaskRepository({
    async invoke(command, args) {
      if (command === 'read_text') return raw;
      await beforeWrite();
      assert.equal(args.expected, raw);
      raw = args.json;
    },
    getData: () => data, setData: value => { data = value; },
  });
  return { repo, get item() { return data.items[0]; }, get disk() { return JSON.parse(raw); },
    set beforeWrite(fn) { beforeWrite = fn; } };
}

test('quit waits for a displayed edit; a second attempt saves it after storage recovers', async () => {
  const f = fixture(), entered = deferred(), writing = deferred();
  f.beforeWrite = () => { entered.resolve(); return writing.promise; };
  touch(f.item, { text: 'last edit' });
  const saving = assert.rejects(f.repo.save(), /offline/);
  await entered.promise;
  let settled = false;
  const quitting = f.repo.drainForQuit().finally(() => { settled = true; });
  const rejected = assert.rejects(quitting, /offline/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  writing.reject(Error('offline'));
  await Promise.all([saving, rejected]);
  assert.equal(f.item.text, 'last edit');
  assert.equal(f.disk.items[0].text, 'Synthetic task');
  f.beforeWrite = () => {};
  await f.repo.drainForQuit();
  assert.equal(f.disk.items[0].text, 'last edit');
});

test('quit commits the completion waiting for animation and retries a failed guarded patch just once', async () => {
  const f = fixture();
  let scheduled, failed = true, writes = 0;
  f.beforeWrite = () => { writes++; if (failed) throw Error('offline'); };
  const controller = createCompletion({ find: () => f.item, render() {}, onError() {},
    schedule(fn) { scheduled = fn; return 7; }, cancel(timer) { assert.equal(timer, 7); },
    patch: (...args) => f.repo.patchIf(...args),
  });
  controller.complete(f.item.id);
  controller.flushPending();
  await assert.rejects(f.repo.drainForQuit(), /offline/);
  assert.equal(f.disk.items[0].status, 'todo');
  failed = false;
  await Promise.all([f.repo.drainForQuit(), f.repo.drainForQuit()]);
  await scheduled();
  assert.equal(writes, 2);
  assert.equal(f.disk.items[0].status, 'done');
});

test('quit joins explicit capture saves and recovers a lost acknowledgement with the original ID', async () => {
  const f = fixture(), writing = deferred();
  let first = true, captureId;
  const capture = createCaptureSession({ ready: () => true, save: async item => {
    captureId ??= item.id;
    assert.equal(item.id, captureId);
    await f.repo.add(item);
    if (first) { first = false; await writing.promise; }
  } });
  capture.edit('Unsubmitted draft');
  await capture.drainForQuit();
  assert.equal(captureId, undefined);
  const submit = capture.submit();
  const quitting = assert.rejects(capture.drainForQuit(), /unsaved_work/);
  writing.reject(Error('ack lost'));
  assert.equal(await submit, false);
  await quitting;
  await capture.drainForQuit();
  assert.equal(capture.snapshot().draft, '');
  assert.equal(f.disk.items.filter(i => i.id === captureId).length, 1);
});

test('quit retries only the explicitly saved protocol revision and never persists new typing', async () => {
  let calls = 0, offline = true;
  const saved = { revision: 'revision-1', notes: '', autoCollect: false };
  const editor = createProtocolEditor({ read: async () => ({ ...saved }),
    async save(notes, revision, autoCollect) {
      calls++;
      assert.equal(revision, 'revision-1');
      if (offline) throw Error('offline');
      return { notes, revision: 'revision-2', autoCollect };
    },
  });
  await editor.load();
  editor.edit('Draft only');
  await editor.drainForQuit();
  assert.equal(calls, 0);
  assert.equal(await editor.save(), false);
  offline = false;
  await editor.drainForQuit();
  assert.equal(calls, 2);
  assert.equal(editor.snapshot().base.notes, 'Draft only');
});

test('retry after a rejected bulk edit cannot apply that edit to tasks added later', async () => {
  const f = fixture(), entered = deferred(), writing = deferred();
  f.beforeWrite = () => { entered.resolve(); return writing.promise; };
  const planAll = items => items.filter(i => !i.deleted).map(i => ({ id: i.id, changes: { status: 'pending' } }));
  const saving = assert.rejects(f.repo.transact(planAll), /offline/);
  await entered.promise;
  const quitting = assert.rejects(f.repo.drainForQuit(), /offline/);
  writing.reject(Error('offline'));
  await Promise.all([saving, quitting]);
  f.beforeWrite = () => {};
  const added = newItem({ text: 'Later task' });
  await f.repo.add(added);
  await f.repo.drainForQuit();
  assert.equal(f.disk.items.find(i => i.text === 'Synthetic task').status, 'pending');
  assert.equal(f.disk.items.find(i => i.id === added.id).status, 'todo');
});

test('quit never overwrites another protocol revision while retrying a failed save', async () => {
  let current = { notes: 'original', revision: 'one', autoCollect: false }, calls = 0;
  const editor = createProtocolEditor({
    read: async () => ({ ...current }), async save(notes, revision) {
      calls++;
      if (revision !== current.revision) throw Error('protocol_conflict');
      throw Error('offline');
    },
  });
  await editor.load();
  editor.edit('local'); await editor.save();
  current = { ...current, notes: 'external', revision: 'two' };
  await assert.rejects(editor.drainForQuit());
  await assert.rejects(editor.drainForQuit());
  assert.equal(calls, 2);
  assert.equal(editor.snapshot().draft, 'local');
  assert.equal(current.notes, 'external');
});

test('quit accepts an already persisted protocol save whose acknowledgement was lost', async () => {
  let current = { notes: '', revision: 'before', autoCollect: false };
  const editor = createProtocolEditor({ read: async () => ({ ...current }),
    async save(notes, revision, autoCollect) {
      if (current.revision !== revision) throw Error('protocol_conflict');
      current = { notes, revision: 'written', autoCollect };
      throw Error('ack_lost');
    },
  });
  await editor.load();
  editor.edit('saved once');
  assert.equal(await editor.save(), false);
  await editor.drainForQuit();
  assert.equal(editor.snapshot().base.revision, 'written');
  assert.equal(editor.snapshot().dirty, false);
});
