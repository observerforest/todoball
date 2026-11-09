import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nextProtocol, parseProtocol } from '../src/protocol/model.js';
import { createProtocolEditor } from '../src/protocol/editor-state.js';
import { createProtocolStore } from '../mcp/protocol-store.mjs';
import { protocolText } from '../src/protocol/content.js';
import { autoCollectRule } from '../src/protocol/auto-collect-rule.js';
import { generateProtocolContent } from '../scripts/mcp/protocol-content.mjs';

function repository() {
  let value = nextProtocol('saved notes');
  return {
    read: async () => ({ ...value }),
    save: async (notes, revision, enabled) => {
      if (revision !== value.revision) throw new Error('protocol_conflict');
      return value = nextProtocol(notes, Date.now(), crypto.randomUUID(), enabled);
    },
    remote() { value = nextProtocol('new remote notes', Date.now(), crypto.randomUUID(), true); },
  };
}

test('collection defaults off for missing and legacy files; invalid values fail closed', () => {
  assert.equal(parseProtocol(null).autoCollect, false);
  const legacy = { version: 1, notes: '', revision: 'r', updatedAt: 1 };
  assert.equal(parseProtocol(JSON.stringify(legacy)).autoCollect, false);
  for (const autoCollect of [true, false]) assert.equal(parseProtocol(JSON.stringify({ ...legacy, autoCollect })).autoCollect, autoCollect);
  for (const autoCollect of [null, 1, 'true', {}, []]) assert.throws(() => parseProtocol(JSON.stringify({ ...legacy, autoCollect })));
});

test('toggling persists immediately without saving an unfinished notes draft', async () => {
  const repo = repository(), editor = createProtocolEditor(repo);
  await editor.load();
  editor.edit('unfinished draft');
  const before = editor.snapshot().base.revision;
  assert.equal(await editor.setAutoCollect(true), true);
  assert.equal((await repo.read()).notes, 'saved notes');
  assert.equal((await repo.read()).autoCollect, true);
  assert.notEqual((await repo.read()).revision, before);
  assert.equal(editor.snapshot().draft, 'unfinished draft');
  assert.equal(editor.snapshot().dirty, true);
  await editor.save();
  assert.equal((await repo.read()).notes, 'unfinished draft');
  assert.equal((await repo.read()).autoCollect, true);
  await editor.setAutoCollect(false);
  const reopened = createProtocolEditor(repo); await reopened.load();
  assert.equal(reopened.snapshot().base.autoCollect, false);
});

test('conflicts and failed toggles never pretend the preference was saved or erase drafts', async () => {
  const repo = repository(), editor = createProtocolEditor(repo);
  await editor.load(); editor.edit('local draft'); repo.remote();
  assert.equal(await editor.setAutoCollect(true), false);
  assert.equal(editor.snapshot().base.autoCollect, false);
  assert.equal(editor.snapshot().draft, 'local draft');
  assert.equal(editor.snapshot().latest.autoCollect, true);
  editor.resolve(true);
  assert.equal(editor.snapshot().base.autoCollect, true);
  assert.equal(editor.snapshot().draft, 'local draft');
  const broken = createProtocolEditor({ read: repo.read, save: async () => { throw Error('offline'); } });
  await broken.load();
  assert.equal(await broken.setAutoCollect(false), false);
  assert.equal(broken.snapshot().base.autoCollect, true);
  assert.equal(broken.snapshot().message, 'protocolSaveFailed');
});

test('toggling cannot overwrite a saved legacy note over the current write limit', async () => {
  let writes = 0;
  const editor = createProtocolEditor({ read: async () => ({ ...nextProtocol(''), notes: 'a'.repeat(16000) }), save: async () => { writes++; } });
  await editor.load(); editor.edit('shorter unsaved draft');
  assert.equal(await editor.setAutoCollect(true), false);
  assert.equal(writes, 0);
  assert.equal(editor.snapshot().draft, 'shorter unsaved draft');
});

test('MCP convention writes preserve the user-owned switch under the shared revision lock', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'float-collection-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createProtocolStore(directory, path.join(directory, 'local-lock'));
  for (const enabled of [true, false]) {
    const saved = nextProtocol('original', Date.now(), crypto.randomUUID(), enabled);
    fs.writeFileSync(path.join(directory, 'protocol.json'), JSON.stringify(saved));
    assert.equal(store.write('updated personal text', saved.revision).autoCollect, enabled);
    assert.equal(store.read().autoCollect, enabled);
  }
});

test('both languages and native generated rules agree with the saved choice', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'float-protocol-rules-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  await generateProtocolContent(directory);
  const generated = JSON.parse(fs.readFileSync(path.join(directory, 'mcp/native/generated/protocol-content.json'), 'utf8'));
  for (const language of ['zh', 'en']) for (const enabled of [true, false]) {
    const value = generated[language];
    assert.equal(`${value.builtin}\n\n- ${value[enabled ? 'autoCollectOn' : 'autoCollectOff']}`, protocolText(language, enabled));
    assert.ok(protocolText(language, enabled).includes(autoCollectRule(language, enabled)));
    assert.ok(!protocolText(language, enabled).includes(autoCollectRule(language, !enabled)));
  }
});
