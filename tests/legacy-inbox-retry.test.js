import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLegacyImporter } from '../src/phone/legacy-importer.js';
import { remainingInbox } from '../src/phone/inbox.js';

function fixture(t, original, beforeFirstAck) {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-inbox-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const inbox = join(dir, 'inbox.txt'), tasks = join(dir, 'todos.json');
  writeFileSync(inbox, original);
  const items = [];
  let first = true, saves = 0, reads = 0;
  const importer = createLegacyImporter({
    items: () => items, append: batch => items.push(...batch),
    persist() { saves++; writeFileSync(tasks, JSON.stringify(items)); },
    changed() {}, report() {},
    async invoke(command, args) {
      if (command === 'read_text') { reads++; return readFileSync(inbox, 'utf8'); }
      assert.equal(command, 'consume_inbox');
      if (first) { first = false; beforeFirstAck(inbox); }
      const rest = remainingInbox(readFileSync(inbox, 'utf8'), args.processed, args.expected);
      writeFileSync(inbox, rest);
    },
  });
  return { inbox, importer, items, disk: () => JSON.parse(readFileSync(tasks, 'utf8')), saves: () => saves, reads: () => reads };
}

test('after a failed acknowledgement the next trigger imports only the newly appended occurrences', async t => {
  const first = 'same\r\n', changed = first + 'same\r\nlater\n{unfinished\r\n';
  const f = fixture(t, first, path => { writeFileSync(path, changed); throw Error('temporary read failure'); });
  assert.equal(await f.importer.request(), false);
  assert.deepEqual(f.disk().map(x => x.text), ['same']);
  const originalId = f.disk()[0].id;
  assert.deepEqual(readFileSync(f.inbox), Buffer.from(changed));
  assert.equal(f.reads(), 1); // Retry only on the next trigger.
  f.items[0].text = 'edited on desktop';
  assert.equal(await f.importer.request(), false); // The malformed line remains.
  assert.deepEqual(f.disk().map(x => x.text), ['edited on desktop', 'same', 'later']);
  assert.equal(f.disk()[0].id, originalId);
  assert.equal(f.importer.importedCount(), 2);
  assert.deepEqual(readFileSync(f.inbox), Buffer.from('{unfinished\r\n'));

  writeFileSync(f.inbox, 'same\n'); // A separate submission after a successful acknowledgement.
  assert.equal(await f.importer.request(), true);
  assert.equal(f.disk().length, 4);
  assert.equal(new Set(f.disk().map(x => x.id)).size, 4);
});

test('changed snapshot is untouched, then an unchanged saved batch retries only its acknowledgement', async t => {
  const changed = 'new top\nfirst\r\n';
  const f = fixture(t, 'first\n', path => writeFileSync(path, changed));
  assert.equal(await f.importer.request(), false);
  assert.deepEqual(readFileSync(f.inbox), Buffer.from(changed));
  assert.equal(await f.importer.request(), true);
  assert.deepEqual(f.disk().map(x => x.text), ['first', 'new top']);
  assert.equal(readFileSync(f.inbox).length, 0);

  const unchanged = fixture(t, 'one', () => { throw Error('file not ready'); });
  assert.equal(await unchanged.importer.request(), false);
  assert.equal(await unchanged.importer.request(), true);
  assert.equal(unchanged.saves(), 1);
  assert.equal(unchanged.importer.importedCount(), 0);
});

test('several unacknowledged snapshots can temporarily omit a previously saved plain occurrence', async () => {
  const items = [];
  let text = 'a', failures = 2;
  const importer = createLegacyImporter({
    items: () => items, append: values => items.push(...values), persist() {}, changed() {}, report() {},
    invoke(command, args) {
      if (command === 'read_text') return text;
      if (failures-- > 0) throw Error('not ready');
      text = remainingInbox(text, args.processed, args.expected);
    },
  });
  assert.equal(await importer.request(), false);
  text = 'b';
  assert.equal(await importer.request(), false);
  text = '';
  assert.equal(await importer.request(), false);
  text = 'a\nb';
  assert.equal(await importer.request(), true);
  assert.deepEqual(items.map(item => item.text), ['a', 'b']);
  assert.equal(text, '');
});

test('acknowledging another snapshot only releases occurrences actually confirmed', async () => {
  const items = [];
  let text = 'a\na', fail = true;
  const importer = createLegacyImporter({
    items: () => items, append: values => items.push(...values), persist() {}, changed() {}, report() {},
    invoke(command, args) {
      if (command === 'read_text') return text;
      if (fail) { fail = false; throw Error('not ready'); }
      text = remainingInbox(text, args.processed, args.expected);
    },
  });
  await importer.request();
  text = 'a\nb'; await importer.request();
  text = 'a'; await importer.request(); // the other unacknowledged occurrence
  assert.deepEqual(items.map(item => item.text), ['a', 'a', 'b']);
  text = 'a'; await importer.request(); // now all original occurrences have been confirmed
  assert.equal(items.length, 4);
});

test('a failed task save never consumes the source, and retry persists the original task ID', async () => {
  let source = 'untimed', fail = true, acknowledgements = 0, disk = [];
  const items = [];
  const importer = createLegacyImporter({
    items: () => items, append: batch => items.push(...batch), changed() {}, report() {},
    persist() {
      if (fail) { fail = false; throw Error('temporary write failure'); }
      disk = items.map(item => ({ ...item }));
    },
    invoke(command, args) {
      if (command === 'read_text') return source;
      acknowledgements++;
      source = remainingInbox(source, args.processed, args.expected);
    },
  });
  assert.equal(await importer.request(), false);
  assert.equal(acknowledgements, 0);
  assert.equal(source, 'untimed');
  const id = items[0].id;
  assert.deepEqual(disk, []);
  assert.equal(await importer.request(), true);
  assert.deepEqual(disk.map(item => item.id), [id]);
  assert.equal(importer.importedCount(), 1);
  assert.equal(source, '');
});

test('the next successful save counts pending tasks even when their source snapshot changed', async () => {
  let source = 'first', blocked = true, disk;
  const items = [];
  const importer = createLegacyImporter({
    items: () => items, append: batch => items.push(...batch), changed() {}, report() {},
    persist() {
      if (blocked) throw Error('temporary failure');
      disk = items.map(item => item.id);
    },
    invoke(command, args) {
      if (command === 'read_text') return source;
      source = remainingInbox(source, args.processed, args.expected);
    },
  });
  await importer.request();
  source = 'first\nsecond';
  blocked = false;
  assert.equal(await importer.request(), true);
  assert.equal(new Set(disk).size, 2);
  assert.equal(importer.importedCount(), 2);
});
