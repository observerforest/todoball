import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureSession, isCompositionKey } from '../src/capture/session.js';

test('capture parses ordinary groups/reminders, saves once and closes only after acknowledgement', async () => {
  let release, calls = 0, closed = 0, recorded;
  const state = createCaptureSession({ ready: () => true, save: async item => { calls++; recorded = item; await new Promise(resolve => { release = resolve; }); }, saved: () => { closed++; } });
  state.edit('#想法 做一个记录工具 @明天9:00');
  const saving = state.submit();
  assert.equal(await state.submit(), false); assert.equal(closed, 0); assert.equal(calls, 1);
  state.edit('must not overwrite pending draft');
  assert.equal(state.snapshot().draft, '#想法 做一个记录工具 @明天9:00');
  release(); assert.equal(await saving, true);
  assert.equal(recorded.tag, '想法'); assert.equal(recorded.text, '做一个记录工具'); assert.ok(recorded.remindAt);
  assert.equal(state.snapshot().draft, ''); assert.equal(closed, 1);
});
test('failed saves retain draft and reuse the same ID on retry; unavailable and empty drafts never save', async () => {
  let ready = false, fail = true, closed = 0;
  const items = [];
  const state = createCaptureSession({ ready: () => ready, saved: () => { closed++; }, save: async item => { items.push(item); if (fail) throw new Error('offline'); } });
  state.edit('a thought'); assert.equal(await state.submit(), false); assert.equal(items.length, 0);
  ready = true; assert.equal(await state.submit(), false); assert.equal(state.snapshot().draft, 'a thought'); assert.equal(closed, 0);
  fail = false; assert.equal(await state.submit(), true); assert.equal(items[0].id, items[1].id);
  state.edit('   '); assert.equal(await state.submit(), false); assert.equal(items.length, 2);
});
test('IME selection keys never submit or close, including WebKit composition-end ordering', () => {
  const state = { composing: false, lastCompositionEnd: 100, now: 200 };
  assert.equal(isCompositionKey({ key: 'Enter', isComposing: true }, state), true);
  assert.equal(isCompositionKey({ key: 'Enter', keyCode: 229 }, state), true);
  assert.equal(isCompositionKey({ key: 'Escape' }, { ...state, composing: true }), true);
  assert.equal(isCompositionKey({ key: 'Enter' }, { ...state, now: 110 }), true);
  assert.equal(isCompositionKey({ key: 'Enter' }, state), false);
});
