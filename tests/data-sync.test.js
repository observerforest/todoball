import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataSync } from '../src/storage/sync.js';
import { createLegacyImporter } from '../src/phone/legacy-importer.js';
import { createCaptureImporter } from '../src/phone/importer.js';
import { createTaskRepository } from '../src/storage/task-repository.js';
import { createTaskLifecycle } from '../src/storage/task-lifecycle.js';
import { createSourceController } from '../src/storage/source-controller.js';
import { createPendingSync } from '../src/storage/pending-sync.js';
import { newItem } from '../src/core.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const options = overrides => ({ reload: async () => true, importInbox: async () => true,
  importCaptures: async () => {}, captureIssue: () => null, canSync: () => true, ...overrides });

test('a queued replay checks readiness again and never reports a previous write', async () => {
  let allowed = true, reads = 0;
  const hold = deferred();
  const pending = createPendingSync({
    changed() {}, allowed: () => allowed,
    serializePending: async run => { if (reads) await hold.promise; return run(); },
    invoke: async command => {
      if (command === 'read_pending_captures') { reads++; return [newItem({ text: 'Task' })]; }
      if (command === 'read_text') return '{"version":1,"items":[]}';
    },
  });
  assert.equal(await pending.start(), true);
  assert.equal(pending.snapshot().written, true);
  const queued = pending.start();
  assert.equal(pending.start(), queued);
  await Promise.resolve();
  allowed = false;
  hold.resolve();
  assert.equal(await queued, false);
  assert.equal(reads, 1);
  assert.equal(pending.snapshot().written, false);
});

for (const mode of ['recovery', 'manual']) {
  test(mode + ' keeps inbox and phone writes outside the pending capture session', async t => {
    const previous = globalThis.document;
    const node = () => ({ append() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {}, classList: { toggle() {} } });
    globalThis.document = { createElement: node, createTextNode: text => text };
    t.after(() => { globalThis.document = previous; });
    const pending = [newItem({ text: 'Offline' })], started = deferred(), release = deferred();
    const id = '12345678-1234-1234-1234-123456789abc';
    const captures = [{ name: id + '.json', content: JSON.stringify({ kind: 'todoball.capture', id,
      version: 1, text: 'Phone', createdAt: '2026-01-01T09:00:00Z', remindAt: null }) }];
    let data = { version: 1, items: [] }, raw = JSON.stringify(data), inbox = 'Inbox';
    let pin, generation = 0, reads = 0, active = mode === 'recovery';
    const invoke = async (cmd, args) => {
      if (cmd === 'storage_source_status') return 'icloud';
      if (cmd === 'read_pending_captures') {
        if (!active) return [];
        reads++;
        pin = generation;
        started.resolve();
        await release.promise;
        return pending.slice();
      }
      if (cmd === 'read_text') return args.name === 'inbox.txt' ? inbox : raw;
      if (cmd === 'read_phone_captures') return captures.slice();
      if (cmd === 'consume_inbox') { inbox = ''; return; }
      if (cmd === 'ack_phone_capture') { captures.shift(); return; }
      if (cmd === 'ack_pending_capture') {
        if (pin !== generation || args.expected !== raw) throw Error('pending_conflict');
        raw = JSON.stringify({ version: 1, items: [...JSON.parse(raw).items, pending.shift()] });
        generation++;
        return;
      }
      assert.equal(cmd, 'write_data_if_unchanged');
      assert.equal(args.expected, raw);
      raw = args.json;
      generation++;
    };
    const access = { getData: () => data, setData: next => { data = next; } };
    const repository = createTaskRepository({ ...access, invoke });
    const imports = { invoke, items: () => data.items, append: values => data.items.push(...values),
      persist: repository.save, changed() {}, report() {} };
    const legacy = createLegacyImporter(imports), phone = createCaptureImporter(imports);
    const sources = createSourceController({ root: node(), base: node(), enabled: true, invoke,
      ready: () => true, locked: () => false, refresh() {}, reload: () => lifecycle.reload(),
      serializePending: run => repository.replayPending(run) });
    const lifecycle = createTaskLifecycle({ ...access, repository, readLegacy: () => null, clearLegacy() {},
      onReady: () => sources.observe(true) });
    t.after(lifecycle.dispose);
    await lifecycle.start();
    await new Promise(resolve => setImmediate(resolve));
    active = true;
    const sync = createDataSync(options({ reload: () => sources.manual(lifecycle.reload),
      importInbox: legacy.request, importCaptures: phone.request }));
    const manual = mode === 'manual' ? sync.request() : null;
    await started.promise;
    // Both watchers fire while the native batch holds the original file.
    const background = Promise.all([legacy.request(), phone.request()]);
    await new Promise(resolve => setImmediate(resolve));
    release.resolve();
    assert.deepEqual(await background, [true, true]);
    if (manual) assert.equal(await manual, true);
    await sources.settle();
    assert.equal(reads, 1);
    assert.equal(pending.length, 0);
    assert.equal(inbox, '');
    assert.equal(captures.length, 0);
    assert.deepEqual(JSON.parse(raw).items.map(item => item.text).sort(), ['Inbox', 'Offline', 'Phone']);
  });
}

test('manual sync joins repeated clicks and waits for both importers after reloading tasks', async () => {
  const read = deferred(), inbox = deferred(), captures = deferred(), calls = [];
  const sync = createDataSync(options({
    reload: async () => { calls.push('read'); return read.promise; },
    importInbox: async () => { calls.push('inbox'); return inbox.promise; },
    importCaptures: async () => { calls.push('captures'); return captures.promise; },
  }));
  const pending = sync.request();
  assert.equal(sync.request(), pending);
  assert.equal(sync.snapshot().phase, 'syncing');
  await Promise.resolve(); assert.deepEqual(calls, ['read']);
  read.resolve(true); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['read', 'inbox', 'captures']);
  inbox.resolve(true); await Promise.resolve();
  assert.equal(sync.snapshot().phase, 'syncing');
  captures.resolve(); assert.equal(await pending, true);
  assert.equal(sync.snapshot().phase, 'success');
});

test('an unreadable task file prevents imports and can be retried manually', async () => {
  let ready = false, imports = 0;
  const sync = createDataSync(options({ reload: async () => ready,
    importInbox: async () => { imports++; return true; } }));
  assert.equal(await sync.request(), false);
  assert.equal(sync.snapshot().phase, 'error'); assert.equal(imports, 0);
  assert.equal(sync.snapshot().reason, 'read');
  ready = true;
  assert.equal(await sync.request(), true); assert.equal(imports, 1);
});

test('failed or invalid phone imports never report success', async () => {
  for (const override of [
    { importInbox: async () => false },
    { importCaptures: async () => { throw Error('synthetic failure'); } },
    { captureIssue: () => ({ failed: true, invalid: 0 }) },
    { captureIssue: () => ({ failed: false, invalid: 1 }) },
  ]) {
    const sync = createDataSync(options(override));
    assert.equal(await sync.request(), false);
    assert.equal(sync.snapshot().phase, 'error');
    assert.equal(sync.snapshot().reason, 'import');
  }
});

test('the update lock prevents a manual read or import', async () => {
  const sync = createDataSync(options({ canSync: () => false, reload: () => assert.fail('locked') }));
  assert.equal(await sync.request(), false); assert.equal(sync.snapshot().phase, 'idle');
});

test('manual reload merges latest file data with pending local edits', async () => {
  const local = { ...newItem({ text: 'Unsaved local task' }), id: 'local' };
  const remote = { ...newItem({ text: 'New agent task' }), id: 'remote' };
  let data = { items: [local] }, raw = JSON.stringify({ items: [remote] }), fail = true;
  const repository = createTaskRepository({ getData: () => data, setData: next => { data = next; },
    invoke: async (command, args) => {
      if (fail) throw Error('file_not_ready');
      if (command === 'read_text') return raw;
      assert.equal(args.expected, raw); raw = args.json;
    } });
  await assert.rejects(repository.save()); fail = false;
  const lifecycle = createTaskLifecycle({ repository, getData: () => data, setData: next => { data = next; }, readLegacy: () => null, clearLegacy() {} });
  const sync = createDataSync(options({ reload: lifecycle.reload }));
  assert.equal(await sync.request(), true);
  assert.deepEqual(new Set(data.items.map(item => item.id)), new Set(['local', 'remote']));
  assert.deepEqual(JSON.parse(raw), data); assert.equal(repository.hasPending(), false);
  lifecycle.dispose();
});

test('legacy import joins background work and only acknowledges saved records', async () => {
  let text = 'A phone task', items = [], saves = 0, acknowledged = 0;
  const write = deferred();
  const importer = createLegacyImporter({ items: () => items, append: values => items.push(...values),
    persist: async () => { saves++; await write.promise; }, changed() {}, report() {},
    invoke: async command => {
      if (command === 'read_text') return text;
      acknowledged++; text = '';
    },
  });
  const first = importer.request();
  assert.equal(importer.request(), first);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(importer.pending(), true); assert.equal(acknowledged, 0);
  write.resolve(); assert.equal(await first, true);
  assert.equal(items.length, 1); assert.equal(saves, 1); assert.equal(acknowledged, 1);
});

test('legacy import surfaces failed saves and invalid records without consuming them', async () => {
  for (const text of ['A phone task', '{broken']) {
    let acknowledged = false;
    const importer = createLegacyImporter({ items: () => [], append() {}, changed() {}, report() {},
      persist: async () => { throw Error('synthetic write failure'); },
      invoke: async command => { if (command === 'read_text') return text; acknowledged = true; },
    });
    assert.equal(await importer.request(), false); assert.equal(acknowledged, false);
  }
});

test('manual sync does not report success when capture batches remain or acknowledgement makes no progress', async () => {
  for (const blockedAck of [false, true]) {
    const records = Array.from({ length: blockedAck ? 1 : 11 }, (_, index) => {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      return { name: `${id}.json`, content: JSON.stringify({ kind: 'todoball.capture', version: 1, id,
        text: 'Synthetic phone record', createdAt: '2026-11-10T00:00:00Z', remindAt: null }) };
    });
    let issue = null, reads = 0;
    const items = [];
    const importer = createCaptureImporter({ items: () => items, append: values => items.push(...values),
      persist: async () => {}, changed() {}, report: value => { issue = value; },
      invoke: async command => {
        if (command === 'read_phone_captures') { reads++; return records.slice(0, 1); }
        if (blockedAck) return false;
        records.shift(); return true;
      },
    });
    const sync = createDataSync(options({ importCaptures: importer.request, captureIssue: () => issue }));
    assert.equal(await sync.request(), false);
    assert.equal(sync.snapshot().phase, 'error');
    assert.ok(records.length > 0); assert.ok(reads <= 10);
    if (!blockedAck) {
      assert.equal(await sync.request(), true);
      assert.equal(records.length, 0); assert.equal(items.length, 11);
    }
  }
});
