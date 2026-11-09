import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, newItem, touch } from '../src/core.js';
import { createTaskRepository, readTaskSnapshot } from '../src/storage/task-repository.js';
import { createTaskLifecycle } from '../src/storage/task-lifecycle.js';
import { renderStorageStatus } from '../src/storage/status.js';

const item = (id, text = id) => ({ ...newItem({ text }), id });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(initial = emptyData()) {
  let raw = JSON.stringify(initial), data = structuredClone(initial), unavailable = false, beforeWrite = async () => {};
  const calls = [];
  const invoke = async (command, args) => {
    calls.push(command);
    if (unavailable) throw new Error('file_not_ready');
    if (command === 'read_text') return raw;
    assert.equal(command, 'write_data_if_unchanged');
    await beforeWrite(args);
    if (args.expected !== raw) throw new Error('data_conflict');
    raw = args.json;
  };
  const repository = createTaskRepository({ invoke, getData: () => data, setData: next => { data = next; }, wait: async () => {} });
  return { invoke, repository, calls,
    get data() { return data; }, set data(value) { data = value; },
    get raw() { return raw; }, set raw(value) { raw = value; },
    set unavailable(value) { unavailable = value; }, set beforeWrite(fn) { beforeWrite = fn; },
  };
}

test('a concurrent MCP change between read and write survives the desktop CAS retry', async () => {
  const original = item('existing');
  const f = fixture({ items: [original] });
  const deletion = touch({ ...original }, { deleted: true });
  const desktop = item('desktop'), mcp = item('mcp');
  f.data.items.push(desktop);
  let raced = false;
  f.beforeWrite = async () => {
    if (!raced) { raced = true; f.raw = JSON.stringify({ items: [deletion, mcp] }); }
  };
  await f.repository.save();
  const saved = JSON.parse(f.raw).items;
  assert.deepEqual(new Set(saved.map(i => i.id)), new Set(['existing', 'mcp', 'desktop']));
  assert.equal(saved.find(i => i.id === 'existing').deleted, true);
  assert.equal(f.calls.filter(c => c === 'write_data_if_unchanged').length, 2);
  assert.equal(f.repository.hasPending(), false);
});

test('an edit while a save is in flight remains in memory and is saved by the next queued write', async () => {
  const f = fixture({ items: [item('task')] });
  const entered = deferred(), resume = deferred();
  f.beforeWrite = async () => { entered.resolve(); await resume.promise; };
  touch(f.data.items[0], { text: 'first' });
  const first = f.repository.save();
  await entered.promise;
  touch(f.data.items[0], { text: 'second' });
  const second = f.repository.save();
  resume.resolve(); await Promise.all([first, second]);
  assert.equal(f.data.items[0].text, 'second');
  assert.equal(JSON.parse(f.raw).items[0].text, 'second');
});

test('conflicts are bounded, failed saves stay pending and can be flushed after recovery', async () => {
  const f = fixture();
  f.data.items.push(item('pending'));
  f.beforeWrite = async () => { throw new Error('data_busy'); };
  await assert.rejects(f.repository.save(), /data_busy/);
  assert.equal(f.calls.filter(c => c === 'write_data_if_unchanged').length, 5);
  assert.equal(f.repository.hasPending(), true);
  f.beforeWrite = async () => {};
  await f.repository.flush();
  assert.equal(JSON.parse(f.raw).items[0].id, 'pending');
  assert.equal(f.repository.hasPending(), false);
});

test('partial files are never treated as empty or overwritten; a missing file is a valid empty snapshot', async () => {
  for (const raw of ['', '{"items":', '{}', 'null']) {
    const f = fixture(); f.raw = raw; f.data.items.push(item('local'));
    await assert.rejects(f.repository.save(), /data_not_ready/);
    assert.equal(f.calls.includes('write_data_if_unchanged'), false);
    assert.equal(f.raw, raw);
  }
  assert.deepEqual(await readTaskSnapshot(async () => null), { raw: null, data: emptyData() });
});

test('placeholder startup still initializes protocol and retries before migrating or importing', async () => {
  const f = fixture({ items: [item('cloud')] });
  f.unavailable = true;
  let protocolLoads = 0, ready = 0, waiting = 0, cleared = 0, retry;
  let legacy = [item('legacy')];
  const lifecycle = createTaskLifecycle({
    repository: f.repository, getData: () => f.data, setData: data => { f.data = data; },
    initializeContext: async () => { protocolLoads++; },
    readLegacy: () => legacy, clearLegacy() { legacy = null; cleared++; },
    onReady() { ready++; assert.equal(JSON.parse(f.raw).items.length, 2); },
    onWaiting() { waiting++; }, schedule(callback) { retry = callback; return 1; }, cancel() { retry = null; },
  });
  assert.equal(await lifecycle.start(), false);
  assert.equal(protocolLoads, 1); assert.equal(ready, 0); assert.equal(cleared, 0);
  assert.equal(typeof retry, 'function');
  retry(); await lifecycle.reload();
  assert.equal(waiting, 2); assert.equal(protocolLoads, 1);
  f.unavailable = false;
  retry(); await lifecycle.reload();
  assert.equal(cleared, 1); assert.ok(ready > 0);
  assert.equal(f.repository.hasPending(), false);
  assert.deepEqual(new Set(JSON.parse(f.raw).items.map(i => i.id)), new Set(['cloud', 'legacy']));
  lifecycle.dispose();
});

test('failed migration keeps legacy copy and the recovery flush precedes enabling editing', async () => {
  const f = fixture(); let legacy = [item('legacy')], ready = false, retry;
  f.beforeWrite = async () => { throw new Error('file_not_ready'); };
  const lifecycle = createTaskLifecycle({
    repository: f.repository, getData: () => f.data, setData: data => { f.data = data; },
    readLegacy: () => legacy, clearLegacy: () => { legacy = null; },
    onReady() { ready = true; assert.equal(JSON.parse(f.raw).items[0].id, 'legacy'); },
    schedule(callback) { retry = callback; return 1; }, cancel() { retry = null; },
  });
  await lifecycle.start();
  assert.equal(ready, false); assert.equal(legacy.length, 1); assert.equal(f.repository.hasPending(), true);
  f.beforeWrite = async () => {};
  retry(); await lifecycle.reload();
  assert.equal(ready, true); assert.equal(legacy, null); assert.equal(f.repository.hasPending(), false);
  lifecycle.dispose();
});

test('recovery merges new disk data and flushes pending edits before importing', async () => {
  const f = fixture({ items: [item('original')] });
  f.unavailable = true; f.data.items.push(item('pending'));
  await assert.rejects(f.repository.save());
  f.raw = JSON.stringify({ items: [item('original'), item('remote')] });
  f.unavailable = false;
  let imports = 0;
  const lifecycle = createTaskLifecycle({
    repository: f.repository, getData: () => f.data, setData: data => { f.data = data; }, readLegacy: () => null,
    clearLegacy() {}, onReady() {
      imports++;
      assert.equal(f.repository.hasPending(), false);
      assert.deepEqual(new Set(JSON.parse(f.raw).items.map(i => i.id)), new Set(['original', 'remote', 'pending']));
    },
  });
  await lifecycle.start(); assert.equal(imports, 1); lifecycle.dispose();
});

test('waiting state disables only task editors and clearly exposes unsaved changes', () => {
  const root = {}, input = {}, pages = [{ setAttribute() {} }, { setAttribute() {} }];
  renderStorageStatus({ root, pages, input, ready: false, pending: true, translate: key => key });
  assert.equal(root.textContent, 'storagePending'); assert.equal(root.hidden, false);
  assert.equal(input.disabled, true); assert.ok(pages.every(p => p.inert));
  renderStorageStatus({ root, pages, input, ready: true, pending: false, translate: key => key });
  assert.equal(root.hidden, true); assert.equal(input.disabled, false); assert.ok(pages.every(p => !p.inert));
});
