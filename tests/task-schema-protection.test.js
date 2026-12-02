import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRetentionAfterEdit, retentionFixture } from './helpers/task-retention.js';
import { createTaskRepository } from '../src/storage/task-repository.js';
import { emptyData } from '../src/core.js';

function fixture(initial, onWrite) {
  let raw = initial, data = emptyData(), writes = 0;
  const errors = [];
  const repo = createTaskRepository({
    async invoke(command, args) {
      if (command === 'read_text') return raw;
      assert.equal(command, 'write_data_if_unchanged');
      if (onWrite) raw = onWrite(raw);
      if (args.expected !== raw) throw Error('data_conflict');
      raw = args.json;
      writes++;
    },
    getData: () => data, setData: value => { data = value; },
    onUnavailable: error => errors.push(String(error)),
  });
  return { repo, errors, get raw() { return raw; }, get writes() { return writes; } };
}

test('newer schemas reject before interpreting the task layout and abandon rejected edits', async () => {
  const raw = '{"tasks":{"secret":"private"},"version":2}';
  const f = fixture(raw);
  for (const action of [() => f.repo.read(), () => f.repo.save(), () => f.repo.add({id:'n',text:'n'}),
    () => f.repo.patchIf('t', {}, {}), () => f.repo.transact(() => assert.fail('future tasks exposed'))]) {
    await assert.rejects(action, /task_schema_newer/);
  }
  assert.equal(f.repo.hasPending(), false);
  assert.equal(f.writes, 0);
  assert.equal(f.raw, raw);
  assert.ok(f.errors.some(e => e.includes('task_schema_newer')));
});

test('patch and unschedule retain opaque fields from disk including exact large numbers', async () => {
  const raw = '{"version":1,"__proto__":{"token":9007199254740993},"items":[{"id":"a","text":"first","extra":[{"p":2.100000000000000001}],"schedule":{"start":1,"end":2,"color":"blue","future":{"literal":"[},:]"}}},{"id":"b","text":"second","extension":1e3000}]}';
  const f = fixture(raw);
  assert.equal(await f.repo.patchIf('a', {}, {text:'edited'}), true);
  assert.match(f.raw, /9007199254740993/);
  assert.match(f.raw, /2\.100000000000000001/);
  assert.match(f.raw, /1e3000/);
  const find = () => JSON.parse(f.raw).items.find(i => i.id === 'a');
  assert.equal(find().text, 'edited');
  assert.deepEqual(find().schedule.future, {literal:'[},:]'});
  await f.repo.patchIf('a', {}, {schedule:null});
  assert.deepEqual(find().schedule, {future:{literal:'[},:]'}});
  assert.equal((await f.repo.read()).data.items.find(i => i.id === 'a').schedule, null);
});

test('a discarded save on a newer library allows installation of the required update', async () => {
  const f = fixture('{"version":2,"tasks":[{}]}');
  await assert.rejects(f.repo.save(), /task_schema_newer/);
  await f.repo.drainForUpdate();
  assert.equal(f.writes, 0);
});

test('after a conflicting edit, preserve extensions from the winning row of the latest disk snapshot', async () => {
  const row = (revision, extension) => ({ id: 'a', text: 'fixture', updatedAt: revision, extension });
  const initial = JSON.stringify({ version: 1, items: [row(1, 'stale')] });
  const changed = JSON.stringify({ version: 1, items: [row(3, 'winner'), row(2, 'older'), row(3, 'tie')] });
  const f = fixture(initial, () => changed);
  assert.equal(await f.repo.patchIf('a', {}, { status: 'done' }), true);
  assert.equal(f.writes, 1);
  assert.deepEqual(JSON.parse(f.raw).items.map(i => [i.status, i.extension]), [['done', 'winner']]);
});

test('a library upgraded between the read and write stays byte-identical on retry', async () => {
  const initial = '{"version":1,"items":[{"id":"a","text":"fixture"}]}';
  const future = '{"version":99,"entries":{}}\n';
  const f = fixture(initial, () => future);
  await assert.rejects(f.repo.patchIf('a', {}, { status: 'done' }), /task_schema_newer/);
  assert.equal(f.writes, 0);
  assert.equal(f.raw, future);
});

test('desktop edits prune an expired deletion with extensions and retain a recent one intact', async () => {
  const f = fixture(JSON.stringify(retentionFixture(Date.now())));
  assert.equal(await f.repo.patchIf('live', {}, { text: 'after' }), true);
  assert.equal(f.writes, 1);
  assertRetentionAfterEdit(f.raw);
});

test('desktop keeps a deletion at exactly 30 days and prunes it one millisecond later', async t => {
  const now = Date.UTC(2026, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const doc = retentionFixture(now);
  const cutoff = now - 30 * 86_400_000;
  doc.items.find(item => item.id === 'recent').updatedAt = cutoff;
  doc.items.find(item => item.id === 'expired').updatedAt = cutoff - 1;
  const f = fixture(JSON.stringify(doc));
  assert.equal(await f.repo.patchIf('live', {}, { text: 'after' }), true);
  assertRetentionAfterEdit(f.raw);
});
