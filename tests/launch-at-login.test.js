import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLoginPreference } from '../src/settings/login-preference.js';

function fixture(initial = 'disabled', asked = false) {
  const calls = [], deadlines = [];
  let state = initial;
  const model = createLoginPreference({
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'set_launch_at_login') state = args.enabled ? 'enabled' : 'disabled';
      return state;
    },
    asked: () => asked, remember: () => { asked = true; },
    schedule: (fn, ms) => { deadlines.push([fn, ms]); return deadlines.length; }, cancel() {},
  });
  return { model, calls, deadlines, asked: () => asked, change: value => { state = value; } };
}

test('only the first observed successful addition prompts and ignoring is permanent', async () => {
  const { model, asked, calls, deadlines } = fixture();
  await model.observe([{ id: 'old' }]);
  await model.observe([{ id: 'old', text: 'edited' }, { id: 'gone', deleted: true }]);
  assert.equal(calls.length, 0);
  await model.observe([{ id: 'new' }]);
  assert.equal(model.snapshot().offer, true);
  assert.equal(asked(), false);
  model.shown();
  model.shown();
  assert.equal(asked(), true);
  assert.equal(deadlines.length, 1);
  assert.equal(deadlines[0][1], 8000);
  deadlines[0][0]();
  await model.observe([{ id: 'another' }]);
  assert.equal(model.snapshot().offer, false);
  assert.equal(calls.length, 1);
  const next = fixture('disabled', true);
  await next.model.observe([]);
  await next.model.observe([{ id: 'new' }]);
  assert.deepEqual(next.calls, []);
});

test('no thanks never registers and affirmative activation can only write once', async () => {
  for (const accept of [false, true]) {
    const { model, calls, asked, change } = fixture();
    await model.observe([]);
    await model.observe([{ id: 'n' }]);
    model.shown();
    await Promise.all([model.respond(accept), model.respond(true)]);
    assert.equal(asked(), true);
    assert.equal(model.snapshot().offer, false);
    assert.equal(model.snapshot().status, accept ? 'enabled' : 'disabled');
    assert.equal(calls.length, accept ? 2 : 1);
    change('disabled');
    await model.check();
    assert.equal(model.snapshot().status, 'disabled');
  }
});

test('settings read back native state, never override conflicts or external disable', async () => {
  for (const status of ['enabled', 'system_disabled', 'move', 'unavailable', 'conflict', 'invalid']) {
    const { model, calls } = fixture(status);
    await model.observe([]);
    await model.observe([{ id: 'n' }]);
    assert.equal(model.snapshot().offer, false);
    if (status !== 'enabled') await model.toggle();
    assert.equal(calls.length, 1);
  }
  const { model, calls } = fixture();
  await model.check();
  await Promise.all([model.toggle(), model.toggle()]);
  await model.toggle();
  assert.deepEqual(calls.slice(1), [['set_launch_at_login', { enabled: true }], ['set_launch_at_login', { enabled: false }]]);
});

test('native startup ignores a second login launch, protects all settings commands', () => {
  const native = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(native, /if !.*--launch-at-login.*\{\s*shell::reveal\(app\)/);
  for (const name of ['launch_at_login_status', 'set_launch_at_login', 'get_legal_notice']) {
    assert.match(native, new RegExp('::' + name + ','));
  }
});

test('a late native resize reveals the offer once, even without a second attribute change', async t => {
  const { attachLoginPrompt } = await import('../src/settings/login-prompt.js');
  const callbacks = [];
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  for (const [key, value] of Object.entries({
    document: { ...element(), createElement: element, body: { classList: { contains: () => false } } },
    MutationObserver: class { observe() {} },
    ResizeObserver: class { constructor(fn) { callbacks.push(fn); } observe() {} },
  })) {
    const old = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (old === undefined) delete globalThis[key]; else globalThis[key] = old; });
  }
  const { model, asked } = fixture();
  let width = 44;
  const host = { ...element(), dataset: {mode:'collapsed'}, get clientWidth() { return width; }, querySelector() { return null; } };
  attachLoginPrompt({host, shell:{setLoginOffer() {}},login:model});
  await model.observe([]); await model.observe([{id:'new'}]);
  assert.equal(asked(), false);
  width = 266;
  callbacks.forEach(fn => fn());
  assert.equal(asked(), true);
});

test('a record entered during an earlier write is not a successful addition yet', async () => {
  const { createTaskRepository } = await import('../src/storage/task-repository.js');
  let data = {version:1,items:[]}, committed;
  const repo = createTaskRepository({
    getData: () => data, setData: value => { data = value; },
    onSaved: items => { committed = items; },
    invoke: async cmd => {
      if (cmd === 'read_text') return null;
      data.items.push({id:'inflight',text:'not saved yet',createdAt:2,updatedAt:2});
    },
  });
  await repo.save();
  assert.equal(data.items.length, 1);
  assert.deepEqual(committed, []);
});

test('login cold start avoids OS activation before setup and when revealing the ball', () => {
  const native = name => readFileSync(new URL('../src-tauri/src/'+name+'.rs', import.meta.url), 'utf8');
  assert.match(native('lib'), /activate_ignoring_other_apps\(!.*login/);
  assert.match(native('shell'), /else if .*login.*\{\s*login_window::show/);
  assert.match(native('shell/login_window'), /todoball_capture_restore_companion/);
  assert.match(native('shell/login_window'), /SW_SHOWNOACTIVATE/);
});

test('a rejected activation leaves a visible failure and never retries the change', async () => {
  let count = 0;
  const model = createLoginPreference({ asked: () => false, remember() {}, schedule() { return 1; }, cancel() {},
    invoke: async cmd => cmd === 'launch_at_login_status' ? 'disabled' : (++count, 'conflict') });
  await model.observe([]); await model.observe([{id:'1'}]); model.shown();
  await model.respond(true); await model.respond(true);
  assert.equal(count, 1);
  assert.equal(model.snapshot().failed, true);
});

test('a successful pending capture can prompt even before the cloud library opens', async () => {
  const { model, calls } = fixture();
  await model.recorded();
  assert.equal(model.snapshot().offer, true);
  model.shown();
  await model.observe([]);
  await model.observe([{ id: 'from-queue' }]);
  assert.equal(calls.length, 1);
});

test('Windows tray and minimize handle a native-only first show on login', () => {
  const native = name => readFileSync(new URL('../src-tauri/src/'+name+'.rs', import.meta.url), 'utf8');
  assert.match(native('shell').split('pub fn toggle_visible')[1].split('#[cfg(test)]')[0], /login_window::hide/);
  assert.match(native('minimize'), /login_window::hide/);
  assert.match(native('shell/login_window'), /SW_HIDE\b/);
});

test('a late click cancels the fading animation during setup and keeps a failure visible', async t => {
  const { attachLoginPrompt } = await import('../src/settings/login-prompt.js');
  let banner, finish, dismiss;
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  for (const [key, value] of Object.entries({
    document: { ...element(), createElement: element, body: { classList: { contains: () => false } } },
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
  })) {
    const old = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (old === undefined) delete globalThis[key]; else globalThis[key] = old; });
  }
  const login = createLoginPreference({
    invoke: cmd => cmd === 'launch_at_login_status' ? 'disabled' : new Promise(resolve => { finish = resolve; }),
    asked: () => false, remember() {}, cancel() {},
    schedule(fn, ms) { assert.equal(ms, 8000); dismiss = fn; return 1; },
  });
  const host = { append(el) { banner = el; }, dataset: { mode: 'expanded' }, querySelector() { return null; } };
  attachLoginPrompt({ host, shell: { setLoginOffer() {} }, login });
  await login.recorded();
  assert.equal(banner.hidden, false);
  const answer = login.respond(true);
  await Promise.resolve();
  assert.match(banner.className, /login-static/);
  finish('conflict');
  await answer;
  assert.match(banner.className, /login-static/);
  assert.equal(banner.hidden, false);
  assert.match(readFileSync(new URL('../src/settings/login-prompt.css', import.meta.url), 'utf8'),
    /\.login-prompt\.login-static\s*\{\s*animation:\s*none/);
  dismiss();
  assert.equal(banner.hidden, true);
});
