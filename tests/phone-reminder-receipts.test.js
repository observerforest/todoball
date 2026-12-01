import test from 'node:test';
import assert from 'node:assert/strict';
import { touch } from '../src/core.js';
import { phoneCapture } from '../src/phone/inbox.js';
import { createCaptureImporter } from '../src/phone/importer.js';
import { createTaskRepository } from '../src/storage/task-repository.js';

const id = '12345678-0000-4000-8000-000000000001';
const createdAt = '2026-11-30T11:20:00Z';
const when = '2026-12-02T15:30:00+08:00';
const capture = { kind: 'todoball.capture', version: 1, id, text: 'example capture', createdAt, remindAt: null, appleReminder: false };
const base = { name: id + '.json', content: JSON.stringify(capture) };
const receipt = { name: id + '.reminder.json', content: JSON.stringify({ id, remindAt: when }) };

function fixture(files, initial = []) {
  let data = { version: 1, items: structuredClone(initial) };
  let raw = JSON.stringify(data);
  const acknowledged = [], reports = [];
  const f = { files, acknowledged, reports, scans: 0, writes: 0, savedEvents: 0,
    get stored() { return JSON.parse(raw); },
    beforeWrite() {}, beforeAck() {},
    replaceDisk(items) { raw = JSON.stringify({ version: 1, items }); },
  };
  async function invoke(command, args) {
    if (command === 'read_text') return raw;
    if (command === 'write_data_if_unchanged') {
      f.beforeWrite(args); f.writes++;
      if (args.expected !== raw) throw Error('data_conflict');
      raw = args.json;
      return;
    }
    if (command === 'read_phone_captures') {
      f.scans++;
      return f.nextBatch ? f.nextBatch() : [...files];
    }
    assert.equal(command, 'ack_phone_capture');
    f.beforeAck(args.name);
    const index = files.findIndex(file => file.name === args.name && file.content === args.content);
    assert.ok(index >= 0);
    files.splice(index, 1);
    acknowledged.push(args.name);
    return true;
  }
  const repository = createTaskRepository({ invoke, getData: () => data, setData: next => { data = next; },
    wait: async () => {}, onSaved: () => { f.savedEvents++; } });
  f.editDuringWrite = (changes, at) => {
    touch(data.items[0], changes, at);
    return repository.save();
  };
  f.importer = createCaptureImporter({ invoke, items: () => data.items, append: added => data.items.push(...added),
    persist: () => repository.save(), transact: propose => repository.transact(propose),
    report: state => reports.push(state), changed() {} });
  return f;
}

test('a confirmation arriving before the body stays until the next scan and becomes one durable linked task', async () => {
  const f = fixture([receipt]);
  await f.importer.request();
  assert.deepEqual(f.acknowledged, []);
  assert.deepEqual(f.reports.at(-1), { invalid: 0, failed: false });
  assert.ok(f.scans <= 2);
  assert.equal(f.writes, 0);
  assert.equal(f.savedEvents, 0);
  f.files.push(base);
  f.beforeAck = name => {
    if (name === receipt.name) assert.equal(f.stored.items[0].phoneReminderAt, Date.parse(when));
  };
  assert.equal(await f.importer.request(), true);
  const [item] = f.stored.items;
  assert.equal(f.stored.items.length, 1);
  assert.equal(item.text, capture.text);
  assert.equal(item.remindAt, Date.parse(when));
  assert.equal(item.phoneReminderAt, item.remindAt);
  assert.equal(item.appleReminder, true);
  assert.deepEqual(new Set(f.acknowledged), new Set([base.name, receipt.name]));
});

test('receipt after restart attaches to the stored task, and a Shortcuts .txt replay requires no rewrite', async () => {
  let f = fixture([base]);
  assert.equal(await f.importer.request(), true);
  f = fixture([receipt], f.stored.items);
  assert.equal(await f.importer.request(), true);
  assert.equal(f.stored.items[0].phoneReminderAt, Date.parse(when));
  const saved = f.stored, writes = f.writes;
  f.files.push({ ...receipt, name: id + '.reminder.txt' });
  assert.equal(await f.importer.request(), true);
  assert.equal(f.writes, writes);
  assert.deepEqual(f.stored, saved);
});

test('a concurrent user reminder edit wins the CAS retry; a late receipt cannot restore the old alarm', async () => {
  const initial = phoneCapture(capture);
  const f = fixture([receipt], [initial]);
  const edited = touch({ ...initial }, { text: 'user edit', remindAt: Date.parse(when) + 60000 });
  f.beforeWrite = () => { f.replaceDisk([edited]); f.beforeWrite = () => {}; };
  assert.equal(await f.importer.request(), true);
  assert.ok(f.writes > 0, 'the stale candidate must have encountered a CAS conflict');
  assert.deepEqual(f.stored.items, [edited]);
  assert.deepEqual(f.acknowledged, [receipt.name]);
});

test('an edited, cleared, completed or deleted phone task is never rearmed by an old receipt', async () => {
  for (const changes of [{ text: 'changed' }, { remindAt: null }, { status: 'done' }, { deleted: true }]) {
    const userVersion = touch(phoneCapture(capture), changes);
    const f = fixture([receipt], [userVersion]);
    assert.equal(await f.importer.request(), true);
    assert.deepEqual(f.stored.items, [userVersion]);
    assert.deepEqual(f.acknowledged, [receipt.name]);
    assert.equal(f.writes, 0);
  }
});

test('a desktop change made while the receipt write is in flight survives a timestamp tie', async () => {
  const initial = phoneCapture(capture);
  const f = fixture([receipt], [initial]);
  const userTime = Date.parse(when) + 60000;
  let pending;
  f.beforeWrite = args => {
    f.beforeWrite = () => {};
    pending = f.editDuringWrite({ text: 'user edit', remindAt: userTime }, JSON.parse(args.json).items[0].updatedAt);
  };
  assert.equal(await f.importer.request(), true);
  await pending;
  assert.equal(f.stored.items[0].text, 'user edit');
  assert.equal(f.stored.items[0].remindAt, userTime);
});

test('an orphan receipt in a rotating batch does not starve a later capture', async () => {
  const f = fixture([receipt, base]);
  f.nextBatch = () => f.scans === 1 ? [receipt] : [...f.files];
  await f.importer.request();
  assert.equal(f.stored.items[0]?.text, capture.text);
  assert.deepEqual(f.files, []);
});

test('failed persistence keeps the receipt for a retry', async () => {
  const f = fixture([receipt], [phoneCapture(capture)]);
  f.beforeWrite = () => { throw Error('synthetic write failure'); };
  assert.equal(await f.importer.request(), false);
  assert.deepEqual(f.files, [receipt]);
  assert.equal(f.stored.items[0].remindAt, null);
  f.beforeWrite = () => {};
  assert.equal(await f.importer.request(), true);
  assert.deepEqual(f.files, []);
});

test('malformed receipts, mismatched names and receipts containing a task body stay on disk', async () => {
  for (const content of ['{', JSON.stringify({ id, remindAt: '2026-12-02T18:00:00' }),
    JSON.stringify({ id: id.replace(/1$/, '2'), remindAt: when }), JSON.stringify({ id, remindAt: when, text: 'extra' })]) {
    const f = fixture([{ ...receipt, content }], [phoneCapture(capture)]);
    assert.equal(await f.importer.request(), false);
    assert.deepEqual(f.acknowledged, []);
    assert.deepEqual(f.reports.at(-1), { invalid: 1, failed: false });
    assert.equal(f.stored.items[0].remindAt, null);
  }
});

for (const invalidTime of ['2026-02-30T10:00:00Z', '2026-12-02T24:00:00+0800']) {
  test(`a receipt with an invalid calendar date or hour is retained: ${invalidTime}`, async () => {
    const f = fixture([{ ...receipt, content: JSON.stringify({ id, remindAt: invalidTime }) }], [phoneCapture(capture)]);
    assert.equal(await f.importer.request(), false);
    assert.deepEqual(f.acknowledged, []);
    assert.deepEqual(f.reports.at(-1), { invalid: 1, failed: false });
    assert.equal(f.writes, 0);
  });
}
