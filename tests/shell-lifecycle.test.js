import test from 'node:test';
import assert from 'node:assert/strict';
import { createShell } from '../src/shell/controller.js';

function element() {
  return {
    style: { setProperty() {} }, dataset: {}, handlers: {}, attributes: {}, classList: { toggle() {} },
    addEventListener(name, fn) { this.handlers[name] = fn; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() {}, removeAttribute() {},
    matches() { return false; },
    querySelector() { return { textContent: "", hidden: false }; },
    animate() { return { finished: Promise.resolve(), cancel() {} }; },
  };
}
async function setup(failCommand, onTimerOpen = () => {}) {
  const elements = Object.fromEntries(['shell', 'card', 'bubble', 'collapse', 'header'].map((id) => [id, element()]));
  const events = {};
  const calls = [];
  let fail = failCommand;
  globalThis.document = {
    getElementById: (id) => elements[id], querySelector: (id) => elements[id],
    querySelectorAll: () => [], addEventListener() {},
    body: { classList: { contains: () => false, remove() {} } },
  };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.requestAnimationFrame = (fn) => queueMicrotask(fn);
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.window = { __TAURI__: {
    window: { getCurrentWindow: () => ({ onMoved: async () => {}, startDragging: async () => {} }) },
    event: { listen: async (name, fn) => { events[name] = fn; } },
    core: { invoke: async (command, args) => {
      calls.push({ command, args });
      if (command === fail) { fail = null; throw new Error('Injected native failure'); }
      if (command === 'plan_shell') return { x: 200, y: 60, width: 340, height: 500 };
      return { x: 800, y: 300 };
    } },
  } };
  const shell = createShell({ isPinned: () => false, onExpanded() {}, onTimerOpen });
  await shell.ready();
  const request = (expanded) => events['shell-request']({ payload: expanded });
  const settled = async () => {
    for (let i = 0; i < 50 && elements.shell.dataset.busy; i++) await new Promise(setImmediate);
    assert.equal(elements.shell.dataset.busy, undefined, 'transition must settle');
  };
  return { shell, elements, calls, request, settled };
}
test('timer display resizes the collapsed native window, opens its mode, and reset restores the ball', async () => {
  const opened = [];
  const { shell, elements, calls, request, settled } = await setup(undefined, kind => opened.push(kind));
  const display = { kind: 'countdown', status: 'paused', label: '24:00', taskName: '写作', description: '倒计时', progress: .1 };
  shell.updateTimer({ running: false, finished: false, display });
  await settled();
  assert.equal(elements.shell.style.width, '268px');
  assert.deepEqual(calls.at(-1).args.geometry, { width: 280, height: 56 });
  const count = calls.length;
  shell.updateTimer({ running: false, finished: false, display: { ...display, label: '23:59' } });
  await settled();
  assert.equal(calls.length, count, 'time ticks must not resize native windows');
  request(true); await settled();
  assert.deepEqual(opened, ['countdown']);
  shell.updateTimer({ running: false, finished: false, display: null });
  request(false); await settled();
  assert.equal(elements.shell.style.width, '44px');
  assert.deepEqual(calls.at(-1).args.geometry, { width: 56, height: 56 });
});
test('timer shape changes during a transition settle to the latest collapsed geometry', async () => {
  const { shell, elements, request, settled } = await setup();
  request(true);
  shell.updateTimer({ finished: false, display: { kind: 'stopwatch', status: 'running', label: '00:02', description: '正计时', progress: .1 } });
  request(false);
  await settled();
  assert.equal(elements.shell.dataset.mode, 'collapsed');
  assert.equal(elements.shell.style.width, '268px');
});

test('the latest request wins and only one native transition runs at a time', async () => {
  const { elements, calls, request, settled } = await setup();
  request(true);
  request(false);
  await settled();
  assert.equal(elements.shell.dataset.mode, 'collapsed');
  assert.equal(elements.bubble.disabled, false);
  assert.equal(elements.card.inert, true);
  assert.deepEqual(calls.filter((x) => x.command === 'finish_shell').map((x) => x.args.expanded), [true, false]);
});
for (const failure of ['plan_shell', 'prepare_shell', 'finish_shell']) {
  test(`${failure} failure restores a usable ball, and the next click works`, async () => {
    const { elements, calls, request, settled } = await setup(failure);
    const log = console.error;
    console.error = () => {};
    try { request(true); await settled(); } finally { console.error = log; }
    assert.equal(elements.shell.dataset.mode, 'collapsed');
    assert.equal(elements.bubble.disabled, false);
    assert.equal(elements.bubble.style.visibility, 'visible');
    assert.equal(calls.filter((x) => x.command === 'shell_ready').length, 2);
    request(true);
    await settled();
    assert.equal(elements.shell.dataset.mode, 'expanded');
    assert.equal(elements.card.inert, false);
  });
}
