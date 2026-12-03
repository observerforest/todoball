import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskLifecycle } from '../src/storage/task-lifecycle.js';
import { renderStorageStatus } from '../src/storage/status.js';

test('future schema cancels an existing retry and never calls migration, flush or imports', async () => {
  let retry = null, reads = 0;
  const unexpected = () => assert.fail('future document must remain untouched');
  const lifecycle = createTaskLifecycle({
    repository: { async read() { reads++; throw Error('task_schema_newer'); }, flush: unexpected },
    readLegacy: unexpected, clearLegacy: unexpected, getData: unexpected, setData: unexpected, onReady: unexpected,
    schedule(callback) { retry = callback; return 1; }, cancel() { retry = null; },
  });
  lifecycle.unavailable(Error('file_not_ready'));
  assert.ok(retry);
  lifecycle.unavailable(Error('task_schema_newer'));
  assert.equal(retry, null);
  assert.equal(await lifecycle.reload(), false);
  assert.equal(retry, null);
  assert.equal(reads, 1);
});

test('future schema has a dedicated status even if an edit is pending', () => {
  const root = {}, input = {}, page = { setAttribute() {} };
  renderStorageStatus({ root, pages: [page], input, ready: false, blockedMessage: 'storageSchemaNewer', pending: true, translate: key => key });
  assert.equal(root.textContent, 'storageSchemaNewer');
  assert.equal(page.inert, true);
  assert.equal(input.disabled, true);
});

test('a schema refusal during flush cannot publish an older read as ready', async () => {
  let release, ready = false;
  const flushing = new Promise(resolve => { release = resolve; });
  const data = { version: 1, items: [] };
  const lifecycle = createTaskLifecycle({
    repository: { read: async () => ({ data }), flush: () => flushing },
    getData: () => data, setData() {}, readLegacy: () => null, clearLegacy() {},
    onReady() { ready = true; },
  });
  const loading = lifecycle.reload();
  await Promise.resolve();
  lifecycle.unavailable(Error('task_schema_newer'));
  release();
  assert.equal(await loading, false);
  assert.equal(ready, false);
});

test('a file change queued during a future-schema read can restore compatibility', async () => {
  let reject, reads = 0;
  const firstRead = new Promise((_, fail) => { reject = fail; });
  const data = { version: 1, items: [] };
  const lifecycle = createTaskLifecycle({
    repository: { read: async () => ++reads === 1 ? firstRead : { data }, flush: async () => {} },
    getData: () => data, setData() {}, readLegacy: () => null, clearLegacy() {},
  });
  const loading = lifecycle.reload();
  void lifecycle.reload();
  reject(Error('task_schema_newer'));
  assert.equal(await loading, true);
  assert.equal(reads, 2);
});

test('missing data directory blocks startup without loading old items or polling an unresolved path', async () => {
  const error = Error('data_directory_unavailable');
  let reads = 0, retries = 0, waiting;
  const unexpected = () => assert.fail('no data or migration operation may run');
  const lifecycle = createTaskLifecycle({
    repository: { read: async () => { reads++; throw error; }, flush: unexpected },
    readLegacy: unexpected, clearLegacy: unexpected, getData: unexpected, setData: unexpected, onReady: unexpected,
    onWaiting: reason => { waiting = reason; }, schedule: () => ++retries,
  });
  assert.equal(await lifecycle.start(), false);
  assert.equal(waiting, error);
  assert.equal(reads, 1);
  assert.equal(retries, 0);
});

test('missing data directory has a dedicated blocking message in the panel', () => {
  const root = {}, input = {}, page = { setAttribute(key, value) { this[key] = value; } };
  renderStorageStatus({ root, pages: [page], input, ready: false,
    blockedMessage: 'storageDirectoryUnavailable', pending: false, translate: key => key });
  assert.equal(root.textContent, 'storageDirectoryUnavailable');
  assert.equal(root.hidden, false);
  assert.equal(page.inert, true);
  assert.equal(page['aria-busy'], 'false');
  assert.equal(input.disabled, true);
});
