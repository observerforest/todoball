import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';

// Run the entry point's actual interval registrations without booting a desktop window.
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const { body } = parse(main, { ecmaVersion: 'latest', sourceType: 'module' });
const intervals = body.filter(node => node.expression?.callee?.name === 'setInterval');

function startClock(t) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const calls = { phoneSync: 0, captures: 0, inbox: 0 };
  const app = {
    setInterval, render() {}, dataLoaded: true, storageLocked: false,
    phoneSync: { sync() { calls.phoneSync++; } },
    captures: { request() { calls.captures++; } },
    importInbox() { calls.inbox++; },
  };
  for (const { start, end } of intervals) runInNewContext(main.slice(start, end), app);
  return { app, calls };
}

test('only Apple sync runs every 30 seconds; phone files get a five-minute fallback', t => {
  const { calls } = startClock(t);
  for (let tick = 1; tick <= 20; tick++) {
    t.mock.timers.tick(29_999);
    assert.deepEqual(calls, { phoneSync: tick - 1, captures: Math.floor((tick - 1) / 10), inbox: 0 });
    t.mock.timers.tick(1);
    assert.deepEqual(calls, { phoneSync: tick, captures: Math.floor(tick / 10), inbox: 0 });
  }
});

test('neither poll runs before data is ready or while an update is locked', t => {
  const { app, calls } = startClock(t);
  app.dataLoaded = false;
  t.mock.timers.tick(300_000);
  app.dataLoaded = true;
  app.storageLocked = true;
  t.mock.timers.tick(300_000);
  assert.deepEqual(calls, { phoneSync: 0, captures: 0, inbox: 0 });
});
