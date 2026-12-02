import test from 'node:test';
import assert from 'node:assert/strict';
import { bindQuitWindow } from '../src/quit/window.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
function events() {
  const target = new EventTarget();
  return { target, quit(attempt) { target.dispatchEvent(new CustomEvent('quit-request', { detail: attempt })); } };
}

test('a window freezes immediately, waits for the edit, and acknowledges only the latest native attempt', async () => {
  const { target, quit } = events();
  let finish, drains = 0, frozen = 0;
  const acks = [];
  bindQuitWindow(target, {
    lock: () => { frozen++; },
    drain: () => { drains++; return new Promise(resolve => { finish = resolve; }); },
    acknowledge: (id, saved) => acks.push([id, saved]),
  });
  quit(1); quit(1); quit(2); quit(1);
  assert.equal(frozen, 1);
  await tick();
  assert.equal(drains, 1);
  assert.deepEqual(acks, []);
  finish(); await tick();
  assert.deepEqual(acks, [[2, true]]);
});

test('retry after a failed edit runs a fresh drain; session shutdown alone never confirms a normal exit', async () => {
  const { target, quit } = events();
  let calls = 0, frozen = 0;
  const acks = [];
  bindQuitWindow(target, {
    lock: () => { frozen++; },
    drain: () => { if (++calls === 2) throw Error('disk full'); },
    acknowledge: (id, saved) => acks.push([id, saved]),
  });
  target.dispatchEvent(new Event('session-ending'));
  await tick();
  assert.equal(calls, 1); assert.equal(frozen, 0); assert.deepEqual(acks, []);
  quit(4); await tick(); quit(5); await tick();
  assert.deepEqual(acks, [[4, false], [5, true]]);
  assert.equal(frozen, 1);
});

test('a bounded system shutdown requests an acknowledgement without locking a cancelled session', async () => {
  const { target, quit } = events();
  let save, frozen = 0;
  const acks = [];
  bindQuitWindow(target, {
    lock: () => { frozen++; }, drain: () => new Promise(resolve => { save = resolve; }),
    acknowledge: (attempt, saved) => acks.push([attempt, saved]),
  });
  target.dispatchEvent(new CustomEvent('session-ending', { detail: 6 }));
  await tick(); save(); await tick();
  assert.equal(frozen, 0); assert.deepEqual(acks, [[6, true]]);
  quit(7); await tick(); save(); await tick();
  assert.equal(frozen, 1); assert.deepEqual(acks, [[6, true], [7, true]]);
});

test('dialog failure restores editing and ignores a cancellation from an older attempt', async () => {
  const { target, quit } = events();
  const locks = [];
  bindQuitWindow(target, { lock: value => locks.push(value), drain: () => {}, acknowledge() {} });
  const click = () => target.dispatchEvent(new Event('click', { cancelable: true }));
  quit(1); await tick(); assert.equal(click(), false);
  target.dispatchEvent(new CustomEvent('quit-cancelled', {detail: 1})); assert.equal(click(), true);
  quit(2); target.dispatchEvent(new CustomEvent('quit-cancelled', {detail: 1}));
  assert.equal(click(), false);
  assert.deepEqual(locks, [true, false, true]);
});
