import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForUpdateSave } from '../src/quit/update-save.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
function clock() {
  const jobs = new Map(); let id = 0;
  return {
    schedule(fn, ms) { assert.equal(ms, 5000); jobs.set(++id, fn); return id; },
    cancel(i) { jobs.delete(i); },
    expire() { assert.equal(jobs.size, 1); const fn = [...jobs.values()][0]; jobs.clear(); fn(); },
    size: () => jobs.size,
  };
}

test('a retry continues waiting for the same update save and never advances while the choice is open', async () => {
  const timer = clock(); let save, choose, preparations = 0, prompts = 0, installed = false;
  const job = waitForUpdateSave({
    prepare: () => { preparations++; return new Promise(resolve => { save = resolve; }); },
    chooseRetry: () => { prompts++; return new Promise(resolve => { choose = resolve; }); }, ...timer,
  }).then(() => { installed = true; });
  await tick(); timer.expire(); await tick();
  assert.equal(prompts, 1); assert.equal(installed, false);
  save(); await tick(); assert.equal(installed, false);
  choose(true); await job;
  assert.equal(preparations, 1); assert.equal(timer.size(), 0);
});

test('Quit Anyway after an update save timeout cannot continue installation, even after a late save', async () => {
  const timer = clock(); let save, installed = false;
  const job = waitForUpdateSave({
    prepare: () => new Promise(resolve => { save = resolve; }),
    chooseRetry: async () => false, ...timer,
  }).then(() => { installed = true; });
  await tick(); timer.expire();
  await assert.rejects(job); save(); await tick();
  assert.equal(installed, false); assert.equal(timer.size(), 0);
});

test('installer handoff and manual restart both wait at their real controller checkpoints', async () => {
  const { createUpdater } = await import('../src/updater/controller.js');
  const timer = clock(), calls = [];
  let stall = 2, checkpoint = 0, finish, choices = 0;
  const native = {
    check: async () => ({ version: 'test' }),
    download: async () => calls.push('download'),
    install: async () => calls.push('install'),
    restart: async () => { calls.push('restart'); throw Error('fixture restart'); },
  };
  const updater = createUpdater({
    available: true, readEnabled: () => false, saveEnabled() {}, native,
    blocker: () => '', activeTimers: () => false, lock() {},
    prepare: () => waitForUpdateSave({
      prepare: () => ++checkpoint === stall ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(),
      chooseRetry: async () => { choices++; return false; }, ...timer,
    }),
  });
  await updater.check();
  const blockedInstall = updater.install();
  await tick(); timer.expire(); await blockedInstall;
  assert.deepEqual(calls, ['download']);
  finish(); await tick();
  assert.deepEqual(calls, ['download']);

  await updater.check(); await updater.install();
  assert.equal(updater.snapshot().phase, 'restartRequired');
  assert.deepEqual(calls, ['download', 'download', 'install', 'restart']);
  stall = checkpoint + 1;
  const blockedRestart = updater.restart();
  await tick(); timer.expire(); await blockedRestart;
  finish(); await tick();
  assert.equal(choices, 2);
  assert.deepEqual(calls, ['download', 'download', 'install', 'restart']);
});
