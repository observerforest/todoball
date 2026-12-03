import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDetachedCaptureState } from '../src/capture/detached-state.js';
import { createDetachedCapture } from '../src/capture/detached-controller.js';
import { timerFixture } from './helpers/timer-dom.js';
import { updateBlocker } from '../src/updater/storage-guard.js';

const message = (generation, phase, extra = {}) => ({ surface: 'detached', generation, phase, ...extra });

test('native capture uses its own window and never presents the ordinary main window across Spaces', () => {
  const source = readFileSync(new URL('../src-tauri/src/capture/mod.rs', import.meta.url), 'utf8');
  assert.match(source, /surface::window\(&?app\)/);
  assert.doesNotMatch(source, /get_webview_window\("main"\)/);
  assert.doesNotMatch(source, /shell::set_ghost/);
});

test('detached draft and pending state block updates even after its window is hidden', () => {
  const saved = [], capture = createDetachedCaptureState({ onSaved: () => saved.push(true) });
  assert.equal(capture.receive(1), false, 'legacy numeric requests belong to the original shell');
  capture.receive(message(1, 'open'));
  assert.equal(updateBlocker({ capture: capture.snapshot() }), 'saveFirst');
  capture.receive(message(1, 'state', { active: true, hasDraft: true, pending: false }));
  capture.receive(message(1, 'close'));
  assert.equal(capture.snapshot().draft, 'capture');
  assert.equal(updateBlocker({ capture: capture.snapshot() }), 'saveFirst');
  capture.receive(message(2, 'open'));
  capture.receive(message(1, 'state', { active: false, hasDraft: false, pending: false, saved: true }));
  assert.deepEqual(saved, [], 'obsolete completion cannot clear a newer draft or play feedback');
  capture.receive(message(2, 'state', { active: true, hasDraft: true, pending: true }));
  assert.equal(capture.snapshot().pending, true);
  capture.receive(message(2, 'close'));
  capture.receive(message(2, 'state', { active: false, hasDraft: false, pending: false, saved: true }));
  capture.receive(message(2, 'state', { active: false, hasDraft: false, pending: false, saved: true }));
  assert.deepEqual(saved, [true]);
  assert.equal(updateBlocker({ capture: capture.snapshot() }), '');
});

test('unknown generations and malformed detached state cannot release the update guard', () => {
  const capture = createDetachedCaptureState({});
  capture.receive(message(1, 'open'));
  for (const value of [message(2, 'state', { active: false, hasDraft: false, pending: false }), message(1, 'state', { active: false, hasDraft: 1, pending: false }), message(-1, 'close'), { ...message(1, 'close'), surface: 'main' }]) {
    assert.equal(capture.receive(value), false);
    assert.equal(capture.snapshot().pending, true);
  }
});

function setup(context, { write = async () => {}, report = async () => {}, beforeClose, initial = { version: 1, items: [] } } = {}) {
  const fixture = timerFixture(context);
  const messages = [], calls = [];
  let raw = JSON.stringify(initial);
  const invoke = async (command, args) => {
    calls.push({ command, args });
    if (command === 'read_text') return raw;
    if (command === 'write_data_if_unchanged') { await write(); assert.equal(args.expected, raw); raw = args.json; return; }
    if (command === 'finish_capture') { await report(args); if (args.report) messages.push({ ...args.report, generation: args.generation }); return true; }
    throw Error(`Unexpected command ${command}`);
  };
  const root = document.createElement('div');
  const capture = createDetachedCapture({ root, invoke, beforeClose });
  root.querySelector('input').setSelectionRange = () => {};
  return { ...fixture, root, capture, messages, calls, raw: () => JSON.parse(raw), replace: next => { raw = JSON.stringify(next); } };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('a blur whose native hide fails leaves the visible draft editable and Escape can retry', async context => {
  context.mock.method(console, 'error', () => {});
  let fail = true, closes = 0;
  const f = setup(context, { report: async args => {
    if (args.report?.active === false) {
      closes++;
      if (fail) throw Error('capture_hide_incomplete');
    }
  } });
  f.capture.open(1);
  const input = f.root.querySelector('input');
  input.value = 'Draft after failed hide'; input.dispatchEvent({ type: 'input' });
  f.capture.blur(); await settle();
  assert.equal(document.activeElement, input);
  assert.equal(f.capture.snapshot().draft, 'Draft after failed hide');
  assert.equal(f.messages.at(-1).active, true);
  fail = false;
  f.root.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
  await settle();
  assert.equal(closes, 2);
  assert.equal(f.messages.at(-1).active, false);
});

test('a still-visible surface can save after failed hide and a delayed offer cannot reopen a closed generation', async context => {
  context.mock.method(console, 'error', () => {});
  let fail = true;
  const f = setup(context, { report: async args => {
    if (args.report?.active === false && fail) throw Error('capture_hide_incomplete');
  } });
  f.capture.open(1);
  f.capture.blur(); await settle();
  const input = f.root.querySelector('input');
  input.value = 'Save after recovery'; input.dispatchEvent({ type: 'input' });
  fail = false;
  f.root.querySelector('.capture-save').click(); await settle();
  assert.equal(f.raw().items.length, 1);
  const count = f.calls.length;
  f.capture.open(1); await settle();
  assert.equal(f.calls.length, count);
  f.capture.open(2); await settle();
  assert.equal(f.messages.at(-1).active, true);
});

test('detached input uses acknowledged CAS writes, reports saved once, and closes with its generation', async context => {
  const f = setup(context);
  f.capture.open(3);
  const input = f.root.querySelector('input');
  input.value = '#test Synthetic capture'; input.dispatchEvent({ type: 'input' });
  f.root.querySelector('.capture-save').click();
  await settle();
  assert.equal(f.raw().items.length, 1);
  assert.equal(f.raw().items[0].text, 'Synthetic capture');
  assert.equal(f.raw().items[0].tag, 'test');
  assert.equal(f.messages.filter(value => value.saved).length, 1);
  assert.deepEqual(f.calls.at(-1), { command: 'finish_capture', args: { restore: true, generation: 3, report: { active: false, hasDraft: false, pending: false, saved: true } } });
  assert.equal(f.capture.snapshot().draft, '');
});

test('focus loss and close cannot hide a saving capture or claim a failed write was saved', async context => {
  let reject;
  const writing = new Promise((_, rejectWrite) => { reject = rejectWrite; });
  const f = setup(context, { write: () => writing });
  f.capture.open(1);
  const input = f.root.querySelector('input');
  input.value = 'Keep failed save'; input.dispatchEvent({ type: 'input' });
  f.root.querySelector('.capture-save').click();
  await settle();
  assert.equal(f.capture.snapshot().pending, true);
  f.capture.blur(); f.capture.dismiss();
  await settle();
  assert.equal(f.messages.some(message => message.active === false), false);
  reject(Error('Synthetic write failure'));
  await settle();
  assert.equal(f.capture.snapshot().draft, 'Keep failed save');
  assert.equal(f.capture.snapshot().pending, false);
  assert.equal(f.messages.some(message => message.saved), false);
  assert.equal(f.messages.at(-1).active, true);
});

test('a repeated shortcut during the fade supersedes the old close without losing its draft', async context => {
  let release;
  const fading = new Promise(resolve => { release = resolve; });
  const f = setup(context, { beforeClose: () => fading });
  f.capture.open(1);
  const input = f.root.querySelector('input');
  input.value = 'Still editing'; input.dispatchEvent({ type: 'input' });
  f.capture.dismiss();
  await settle();
  f.capture.open(2);
  release();
  await settle();
  assert.equal(f.capture.snapshot().draft, 'Still editing');
  assert.equal(f.messages.some(message => message.active === false), false);
  assert.equal(f.messages.at(-1).generation, 2);
});

test('a repeated native shortcut during CAS save rejects old reports and closes the acknowledged new generation', async context => {
  context.mock.method(console, 'error', () => {});
  let finishWrite, releaseReport, current = 1;
  const writing = new Promise(resolve => { finishWrite = resolve; });
  const delayedReport = new Promise(resolve => { releaseReport = resolve; });
  const f = setup(context, {
    write: () => writing,
    async report(args) {
      if (args.generation === 1) await delayedReport;
      if (args.generation !== current) throw Error('capture_report_rejected');
    },
  });
  f.capture.open(1);
  const input = f.root.querySelector('input');
  input.value = 'Synthetic capture during shortcut'; input.dispatchEvent({ type: 'input' });
  f.root.querySelector('.capture-save').click();
  await settle();
  assert.equal(f.capture.snapshot().pending, true);
  current = 2; f.capture.open(2);
  releaseReport();
  await settle();
  assert.equal(f.messages.some(value => value.generation === 1), false);
  assert.ok(f.messages.some(value => value.generation === 2 && value.pending));
  finishWrite();
  await settle();
  assert.equal(f.raw().items.length, 1);
  assert.equal(f.raw().items[0].text, 'Synthetic capture during shortcut');
  assert.deepEqual(f.capture.snapshot(), { draft: '', pending: false, error: '' });
  assert.deepEqual(f.calls.at(-1).args, { restore: true, generation: 2, report: { active: false, hasDraft: false, pending: false, saved: true } });
  assert.equal(f.messages.filter(value => value.saved).length, 1);
});

test('detached escape and focus loss preserve the draft but only explicit close restores focus', async context => {
  const f = setup(context);
  f.capture.open(2);
  const input = f.root.querySelector('input');
  input.value = 'Retain me'; input.dispatchEvent({ type: 'input' });
  f.root.querySelector('.capture-close').click();
  await settle();
  assert.equal(f.capture.snapshot().draft, 'Retain me');
  assert.deepEqual(f.calls.at(-1).args, { restore: true, generation: 2, report: { active: false, hasDraft: true, pending: false, saved: false } });
  f.capture.open(4);
  assert.equal(input.value, 'Retain me');
  f.capture.blur();
  await settle();
  assert.deepEqual(f.calls.at(-1).args, { restore: false, generation: 4, report: { active: false, hasDraft: true, pending: false, saved: false } });
  assert.equal(f.messages.at(-1).hasDraft, true);
});

test('save finishes once while a newer native request has not reached the visible page, then closes the new generation', async context => {
  context.mock.method(console, 'error', () => {});
  let current = 1;
  const f = setup(context, { report: async args => {
    if (args.generation !== current) throw Error('capture_report_rejected');
  } });
  f.capture.open(1); await settle();
  // Native has accepted another shortcut, but its new offer is delayed.
  current = 2;
  const input = f.root.querySelector('input');
  input.value = 'Save across repeated shortcut'; input.dispatchEvent({ type: 'input' });
  f.root.querySelector('.capture-save').click(); await settle();
  assert.equal(f.raw().items.length, 1);
  assert.equal(f.capture.snapshot().draft, '');
  assert.equal(f.messages.some(value => value.saved), false);
  f.capture.open(2); await settle();
  assert.equal(f.raw().items.length, 1, 'take over the close without writing the task again');
  assert.deepEqual(f.calls.at(-1).args, { restore: true, generation: 2, report: { active: false, hasDraft: false, pending: false, saved: true } });
  assert.equal(f.messages.filter(value => value.saved).length, 1);
});

test('a newer draft typed after a deferred saved-close is not discarded when the next offer arrives', async context => {
  context.mock.method(console, 'error', () => {});
  let current = 1;
  const f = setup(context, { report: async args => {
    if (args.generation !== current) throw Error('capture_report_rejected');
  } });
  f.capture.open(1); await settle();
  current = 2;
  const input = f.root.querySelector('input');
  input.value = 'First saved thought'; input.dispatchEvent({ type: 'input' });
  f.root.querySelector('.capture-save').click(); await settle();
  input.value = 'Keep this newer draft'; input.dispatchEvent({ type: 'input' });
  f.capture.open(2); await settle();
  assert.equal(f.capture.snapshot().draft, 'Keep this newer draft');
  assert.equal(f.raw().items.length, 1);
  assert.equal(f.messages.at(-1).active, true);
  f.capture.dismiss(); await settle();
  assert.equal(f.messages.at(-1).saved, false);
  assert.equal(f.messages.at(-1).hasDraft, true);
});

test('detached quick capture blocks a newer library on open and on a concurrent save', async context => {
  const future = { version: 2, items: [{ unexpected: 'fixture' }] };
  const f = setup(context, { initial: future });
  f.capture.open(1); await settle();
  const input = f.root.querySelector('input'), save = f.root.querySelector('.capture-save');
  assert.equal(input.readOnly, true);
  assert.equal(save.disabled, true);
  assert.match(f.root.querySelector('.capture-status').textContent, /TodoBall/);
  assert.deepEqual(f.raw(), future);
  f.capture.dismiss(); await settle();
  f.replace({ version: 1, items: [] });
  f.capture.open(2); await settle();
  assert.equal(input.readOnly, false);
  input.value = 'Retained draft'; input.dispatchEvent({ type: 'input' });
  f.replace(future);
  save.click(); await settle();
  assert.equal(f.capture.snapshot().draft, 'Retained draft');
  assert.equal(save.disabled, true);
  assert.match(f.root.querySelector('.capture-status').textContent, /TodoBall/);
  assert.deepEqual(f.raw(), future);
  const discard = f.root.querySelector('.capture-discard');
  assert.equal(discard.hidden, false);
  discard.click(); await settle();
  assert.equal(f.capture.snapshot().draft, '');
  assert.equal(discard.hidden, true);
  assert.equal(f.root.querySelector('.capture-save').disabled, true);
  assert.equal(f.messages.some(report => report.saved), false);
});

test('failed detached submissions can be reopened for quit without submitting ordinary hidden drafts', async context => {
  let fail;
  let blocked = true;
  const f = setup(context, { write: () => blocked ? new Promise((_, reject) => { fail = reject; }) : Promise.resolve() });
  f.capture.open(1);
  const input = f.root.querySelector('input');
  input.value = 'Detached fixture'; input.dispatchEvent({ type: 'input' });
  await f.capture.drainForQuit();
  assert.deepEqual(f.raw().items, []);
  f.root.querySelector('.capture-save').click();
  const quitting = f.capture.drainForQuit();
  await settle();
  assert.equal(f.capture.snapshot().pending, true);
  fail(Error('offline'));
  await assert.rejects(quitting);
  f.capture.blur(); await settle();
  assert.equal(f.calls.filter(call => call.command === 'finish_capture' && call.args.report?.active === false).at(-1).args.report.hasSubmitted, true);
  blocked = false;
  f.capture.open(2); await settle(); // Native has approved the new visible session.
  await f.capture.drainForQuit(); await settle();
  assert.deepEqual(f.raw().items.map(item => item.text), ['Detached fixture']);
  const writes = f.calls.filter(call => call.command === 'write_data_if_unchanged');
  assert.equal(JSON.parse(writes[0].args.json).items[0].id, JSON.parse(writes[1].args.json).items[0].id);
});

test('a missing directory makes detached capture read-only before its first presentation', async context => {
  const f = setup(context);
  f.capture.open(1, true);
  const input = f.root.querySelector('input'), save = f.root.querySelector('.capture-save');
  assert.equal(input.readOnly, true);
  assert.equal(save.disabled, true);
  assert.match(f.root.querySelector('.capture-status').textContent, /找不到 TodoBall 的数据文件夹|TodoBall’s data folder could not be found/);
  input.value = 'should never be saved';
  input.dispatchEvent({ type: 'input' });
  save.click();
  await settle();
  assert.equal(f.capture.snapshot().draft, '');
  assert.equal(f.calls.some(call => ['read_text', 'write_data_if_unchanged'].includes(call.command)), false);
});
