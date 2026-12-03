import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneCapture, prepareInbox, remainingInbox } from '../src/phone/inbox.js';
import { normalize, merge, touch } from '../src/core.js';

const capture = (changes = {}) => ({ kind: 'todoball.capture', version: 1, id: 'ABCDEF01-2345-4567-8901-234567890ABC', text: '#work 写周报', createdAt: '2026-11-08T10:00:00+08:00', remindAt: '2026-11-09T09:00:00+08:00', appleReminder: true, ...changes });

test('phone capture keeps exact cross-device identity, explicit alarm and ownership through normalization and MCP edits', () => {
  const task = phoneCapture(capture());
  assert.equal(task.id, capture().id);
  assert.equal(task.text, '写周报'); assert.equal(task.tag, 'work');
  assert.equal(task.remindAt, Date.parse(capture().remindAt));
  const copy = normalize({ items: [task] }); touch(copy.items[0], { status: 'done' });
  assert.equal(merge({ items: [task] }, copy).items[0].appleReminder, true);
});

test('replayed captures and existing tombstones cannot create duplicate tasks or undo desktop edits', () => {
  const raw = JSON.stringify(capture());
  const first = prepareInbox(raw + '\n' + raw, []);
  assert.equal(first.items.length, 1);
  touch(first.items[0], { deleted: true, text: 'Desktop edit' });
  assert.equal(prepareInbox(raw, first.items).items.length, 0);
});

test('partial, malformed, future and unzoned records are retained while valid records are acknowledged', () => {
  const bad = [capture({ createdAt: '2026-11-08T10:00:00' }), capture({ id: '../bad' }), capture({ version: 2 }), capture({ remindAt: null }), capture({ appleReminder: 'true' }), capture({ text: '  ' })].map(JSON.stringify);
  const valid = JSON.stringify(capture({ remindAt: null, appleReminder: false, text: 'Unscheduled @明天9点' }));
  const partial = '{"kind":"todoball.capture",';
  const content = [...bad, valid, partial].join('\n');
  const batch = prepareInbox(content, []);
  assert.equal(batch.invalid, bad.length + 1);
  assert.equal(batch.items.length, 1); assert.equal(batch.items[0].remindAt, null);
  assert.equal(batch.items[0].text, 'Unscheduled @明天9点');
  assert.equal(batch.processed, valid);
  assert.equal(remainingInbox(content, batch.processed, content), [...bad, partial].join('\n'));
});

test('legacy Shortcut text remains compatible and acknowledgement preserves later phone appends', () => {
  const original = '2026-11-08T10:00:00+08:00 #work 写周报 @20分钟后';
  const batch = prepareInbox(original, []);
  assert.equal(batch.items[0].remindAt, Date.parse('2026-11-08T10:20:00+08:00'));
  const later = JSON.stringify(capture());
  assert.throws(() => remainingInbox(original + '\n' + later, batch.processed, original), /inbox_changed/);
});

test('legacy acknowledgement rejects a changed or unavailable snapshot before preview storage writes', () => {
  const saved = 'first';
  for (const current of ['first\r\nsecond\r\n', 'first revision', null, '']) {
    assert.throws(() => remainingInbox(current, saved, saved), /inbox/);
  }
});

test('acknowledgement removes exact line occurrences and leaves the other bytes intact', () => {
  const source = 'same\r\n{partial\r\n\r\nsame\nlast';
  assert.equal(remainingInbox(source, 'same', source), '{partial\r\n\r\nsame\nlast');
  assert.throws(() => remainingInbox(source, 'absent', source), /inbox/);
});
