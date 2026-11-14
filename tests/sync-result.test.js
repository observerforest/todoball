import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataSync } from '../src/storage/sync.js';
import { createSyncButton } from '../src/storage/sync-button.js';
import { createCaptureImporter } from '../src/phone/importer.js';
import { createLegacyImporter } from '../src/phone/legacy-importer.js';
import { setLanguage } from '../src/i18n/index.js';

const id = '00000000-0000-4000-8000-000000000001';
const capture = { name: `${id}.txt`, content: JSON.stringify({ kind: 'todoball.capture', version: 1, id,
  text: 'Synthetic capture', createdAt: '2026-11-14T00:00:00Z', remindAt: null }) };

test('saved captures with retained invalid or unacknowledged files report partial import, not failure', async () => {
  for (const retainedInvalid of [false, true]) {
    const records = retainedInvalid ? [capture, { name: 'invalid.json', content: '{' }] : [capture];
    const items = [];
    let issue = null;
    const importer = createCaptureImporter({ items: () => items, append: values => items.push(...values),
      persist: async () => {}, changed() {}, report: value => { issue = value; },
      invoke: async (command, args) => {
        if (command === 'read_phone_captures') return [...records];
        if (!retainedInvalid) return false;
        records.splice(records.findIndex(record => record.name === args.name), 1); return true;
      },
    });
    const sync = createDataSync({ reload: async () => true, importInbox: async () => true,
      importCaptures: importer.request, captureIssue: () => issue, canSync: () => true,
      importedCount: () => importer.importedCount() });
    assert.equal(await sync.request(), false); // Remaining files still need attention.
    assert.equal(items.length, 1);
    assert.equal(sync.snapshot().phase, 'partial');
    assert.equal(sync.snapshot().imported, 1);
    assert.equal(await sync.request(), false);
    assert.equal(sync.snapshot().imported, 0); // A replay is not a new import.
  }
});

test('a failed save never increments the successful import count', async () => {
  const importer = createCaptureImporter({ items: () => [], append() {}, changed() {}, report() {},
    persist: async () => { throw Error('synthetic disk failure'); }, invoke: async () => [capture] });
  assert.equal(await importer.request(), false);
  assert.equal(importer.importedCount(), 0);
  const legacy = createLegacyImporter({ items: () => [], append() {}, changed() {}, report() {},
    persist: async () => { throw Error('synthetic disk failure'); }, invoke: async () => 'Synthetic legacy entry' });
  assert.equal(await legacy.request(), false);
  assert.equal(legacy.importedCount(), 0);
});

test('a persisted legacy entry remains counted when the acknowledgement fails', async () => {
  const items = [];
  const legacy = createLegacyImporter({ items: () => items, append: values => items.push(...values), changed() {}, report() {},
    persist: async () => {}, invoke: async command => {
      if (command === 'read_text') return 'Synthetic legacy entry';
      throw Error('synthetic acknowledgement failure');
    } });
  assert.equal(await legacy.request(), false);
  assert.equal(legacy.importedCount(), 1);
});

function fixture(initial = { phase: 'idle' }) {
  let state = initial, changed;
  const timers = [], cancelled = [];
  const button = { dataset: {}, events: {}, setAttribute() {}, addEventListener(type, handler) { this.events[type] = handler; } };
  const status = { textContent: '', dataset: {} };
  const control = createSyncButton({ button, status, context: () => 'cloud',
    sync: { snapshot: () => state, subscribe: listener => { changed = listener; }, request() {} },
    schedule: (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; },
    cancel: timer => cancelled.push(timer),
  });
  return { button, status, control, timers, cancelled, change(next) { state = next; changed(); } };
}

test('finished sync messages disappear after three seconds and stay hidden during refresh', () => {
  for (const phase of ['success', 'partial', 'error']) {
    const view = fixture(); view.change({ phase, imported: 1 });
    assert.ok(view.status.textContent.length > 0);
    assert.equal(view.timers[0]?.delay, 3000);
    view.timers[0].callback();
    assert.equal(view.status.textContent, '');
    view.control.refresh();
    assert.equal(view.status.textContent, '');
    assert.ok(view.button.title.length > 0); // The tooltip retains the last result.
  }
});

test('an old dismissal cannot hide a new running or completed sync', () => {
  const view = fixture(); view.change({ phase: 'success' });
  const old = view.timers[0]; view.change({ phase: 'syncing' });
  assert.ok(view.cancelled.includes(old));
  old.callback(); assert.notEqual(view.status.textContent, '');
  assert.equal(view.status.dataset.state, 'syncing');
  view.change({ phase: 'success' }); old.callback();
  assert.notEqual(view.status.textContent, '');
  view.timers.at(-1).callback(); assert.equal(view.status.textContent, '');
});

test('partial results explicitly describe saved records in both languages', () => {
  for (const language of ['zh', 'en']) {
    setLanguage(language);
    const view = fixture({ phase: 'partial', imported: 2 });
    assert.match(view.status.textContent, /2/);
    assert.match(view.status.textContent, language === 'zh' ? /已导入/ : /Imported/);
  }
  setLanguage('zh');
});
