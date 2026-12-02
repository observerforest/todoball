import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureImporter } from '../src/phone/importer.js';
import { phoneCapture } from '../src/phone/inbox.js';
import { normalize, touch } from '../src/core.js';

const payload = n => ({ kind: 'todoball.capture', version: 1, id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, text: `Capture ${n}`, createdAt: '2026-11-08T09:00:00Z', remindAt: '2026-11-08T10:00:00Z', appleReminder: true });
const record = n => ({ name: `${payload(n).id}.json`, content: JSON.stringify(payload(n)) });

test('Shortcut text files import with the original date and deduplicate their JSON counterpart', async () => {
  const capture = { ...payload(1), createdAt: '2026-11-08T17:00:00+08:00' };
  const records = [{ name: `${capture.id}.txt`, content: JSON.stringify(capture) }, record(1)];
  const items = [], saved = [], acknowledged = [];
  const importer = createCaptureImporter({ items: () => items, append: added => items.push(...added),
    persist: async () => saved.push(JSON.stringify(items)), changed() {}, report() {},
    invoke: async (command, args) => {
      if (command === 'read_phone_captures') return [...records];
      assert.ok(saved.length); acknowledged.push(args.name);
      records.splice(records.findIndex(value => value.name === args.name), 1); return true;
    },
  });
  assert.equal(await importer.request(), true);
  assert.equal(items.length, 1);
  assert.equal(items[0].createdAt, Date.parse(capture.createdAt));
  assert.deepEqual(acknowledged, [`${capture.id}.txt`, `${capture.id}.json`]);
  assert.equal(records.length, 0);
});

test('per-file importer persists first, drains a record arriving during acknowledgement and deduplicates a replay', async () => {
  const items = [], records = [record(1)], events = [];
  let appended = false;
  const importer = createCaptureImporter({ items: () => items, append: added => items.push(...added),
    persist: async () => events.push('save'), changed() {}, report() {},
    invoke: async (command, args) => {
      if (command === 'read_phone_captures') return [...records];
      assert.equal(events.at(-1), 'save'); events.push('ack');
      records.splice(records.findIndex(entry => entry.name === args.name), 1);
      if (!appended) { appended = true; records.push(record(2)); }
      return true;
    },
  });
  await importer.request();
  assert.equal(items.length, 2); assert.equal(records.length, 0);
  records.push(record(1)); await importer.request();
  assert.equal(items.length, 2); assert.equal(records.length, 0);
});

test('failed persistence does not acknowledge the phone file; retry saves the same task ID once', async () => {
  const items = [], records = [record(1)];
  let fail = true, acknowledged = 0, issue;
  const importer = createCaptureImporter({ items: () => items, append: added => items.push(...added),
    persist: async () => { if (fail) throw new Error('synthetic disk failure'); }, changed() {}, report: state => { issue = state; },
    invoke: async command => {
      if (command === 'read_phone_captures') return [...records];
      acknowledged++; records.length = 0; return true;
    },
  });
  await importer.request(); assert.equal(acknowledged, 0); assert.equal(issue.failed, true);
  fail = false; await importer.request();
  assert.equal(items.length, 1); assert.equal(acknowledged, 1); assert.equal(issue.failed, false);
});

test('invalid capture files are retained and surfaced; repeated unchanged acknowledgements cannot spin', async () => {
  const records = [{ name: 'broken.json', content: '{' }, record(1)], items = [];
  let reads = 0, acknowledgements = 0, issue;
  const importer = createCaptureImporter({ items: () => items, append: added => items.push(...added), persist: async () => {}, changed() {}, report: state => { issue = state; },
    invoke: async command => {
      if (command === 'read_phone_captures') { reads++; return records; }
      acknowledgements++; return false;
    },
  });
  await importer.request(); assert.equal(reads, 2); assert.equal(acknowledgements, 1);
  assert.equal(issue.invalid, 1); assert.equal(items.length, 1);
});

test('phone-created alarm receipt prevents late duplicate delivery without marking a future alarm notified', () => {
  const item = phoneCapture(payload(1));
  assert.equal(item.notified, false);
  assert.equal(item.phoneReminderAt, item.remindAt);
  assert.equal(normalize({ items: [item] }).items[0].phoneReminderAt, item.remindAt);
  touch(item, { text: 'renamed' }); assert.equal(item.phoneReminderAt, item.remindAt);
  touch(item, { remindAt: item.remindAt + 60000, notified: false });
  assert.equal(item.phoneReminderAt, undefined);
  const completed = phoneCapture(payload(2)); touch(completed, { status: 'done' });
  assert.equal(completed.phoneReminderAt, undefined);
});

test('unknown versions of capture and receipt remain quietly queued alongside an importable capture', async () => {
  const future = [
    { name: record(1).name, content: '{"version":2,"future":"opaque body"}' },
    { name: payload(2).id + '.reminder.json', content: '{"version":2,"future":"opaque receipt"}' },
  ];
  const records = [...future, record(3)], items = [], reports = [];
  const importer = createCaptureImporter({ items: () => items, append: added => items.push(...added),
    persist: async () => {}, changed() {}, report: state => reports.push(state),
    invoke: async (command, args) => {
      if (command === 'read_phone_captures') return [...records];
      assert.equal(args.name, record(3).name);
      records.splice(records.findIndex(value => value.name === args.name), 1);
      return true;
    },
  });
  assert.equal(await importer.request(), true);
  assert.deepEqual(records, future);
  assert.deepEqual(items.map(item => item.id), [payload(3).id]);
  assert.ok(reports.every(report => !report.failed && !report.invalid));
});
