import test from 'node:test';
import assert from 'node:assert/strict';
import { timerFixture } from './helpers/timer-dom.js';

async function bootstrap(context) {
  const fixture = timerFixture(context), events = new Map(), calls = [];
  const root = fixture.root;
  document.getElementById = () => root;
  document.documentElement = document.createElement('html');
  const oldMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  context.after(() => { globalThis.matchMedia = oldMedia; });
  window.addEventListener = (name, callback) => { events.set(name, callback); };
  window.__TAURI__ = { core: { async invoke(command, args) {
    calls.push({ command, args });
    if (command === 'finish_capture' && args.activate === true) {
      assert.ok(events.has('capture-request'), 'listen before requesting native state');
      root.querySelector('input').setSelectionRange = () => {};
      events.get('capture-request')({ detail: 7 });
    }
    return true;
  } } };
  await import(`../src/capture/detached-entry.js?bootstrap=${Date.now()}-${Math.random()}`);
  await new Promise(resolve => setImmediate(resolve));
  return { root, events, calls, writes: fixture.writes };
}

test('a cold capture page pulls its current session after installing listeners, even when its first notification was lost', async context => {
  const f = await bootstrap(context);
  assert.ok(f.calls.some(call => call.command === 'finish_capture' && call.args.activate === true));
  assert.equal(document.activeElement, f.root.querySelector('input'));
  assert.ok(f.calls.some(call => call.args.report?.active === true && call.args.generation === 7));
});

test('a surface shown before keyboard focus arrives recovers its current session on focus and can dismiss', async context => {
  const f = await bootstrap(context);
  document.activeElement = null;
  f.events.get('focus')?.({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.activeElement, f.root.querySelector('input'));
  f.root.querySelector('.capture-close').click();
  await new Promise(resolve => setTimeout(resolve, 130));
  assert.ok(f.calls.some(call => call.args.report?.active === false && call.args.generation === 7));
});

test('capture uses the system default without turning it into a saved user choice', async context => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { languages: ['en-US'], language: 'en-US' } });
  context.after(() => { if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor); else delete globalThis.navigator; });
  const f = await bootstrap(context);
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(f.writes.some(write => write.key === 'todoball.language.v1'), false);
  localStorage.setItem('todoball.language.v1', 'zh');
  f.events.get('storage')({ key: 'todoball.language.v1' });
  assert.equal(document.documentElement.lang, 'zh-CN');
});
