import test from 'node:test';
import assert from 'node:assert/strict';
import { createShell } from '../src/shell/controller.js';

function element() {
  const classes = new Set();
  return {
    style: { setProperty() {} }, dataset: {}, handlers: {}, attributes: {}, children: [],
    classList: { toggle() {}, add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    append(...children) { this.children.push(...children); },
    addEventListener(name, fn) { this.handlers[name] = fn; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() {}, removeAttribute() {}, setPointerCapture() {}, matches() { return false; },
    querySelector() { return { textContent: '', hidden: false }; },
    animate() { return { finished: Promise.resolve(), cancel() {} }; },
  };
}

async function session(stored = new Map()) {
  const elements = Object.fromEntries(['shell', 'card', 'bubble', 'quick-capture', 'collapse', 'minimize', 'header', '#timer-overlay .overlay-heading'].map(id => [id, element()]));
  const calls = [], events = {};
  globalThis.document = {
    getElementById: id => elements[id], querySelector: id => elements[id],
    querySelectorAll: () => [], addEventListener() {}, createElement: element,
    body: { classList: { contains: () => false, remove() {} } },
  };
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  globalThis.requestAnimationFrame = fn => queueMicrotask(fn);
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.window = { __TAURI__: {
    window: { getCurrentWindow: () => ({
      onMoved: async callback => {
        events.moved = callback;
        callback({ payload: { x: 1400, y: 850 } });
      },
      startDragging: async () => { calls.push({ command: 'drag' }); },
    }) },
    event: { listen: async (name, callback) => { events[name] = callback; } },
    core: { invoke: async (command, args) => { calls.push({ command, args }); } },
  } };
  const shell = createShell({ isPinned: () => false, onExpanded() {} });
  await shell.ready();
  return { elements, calls, stored, moved: position => events.moved({ payload: position }) };
}

test('dragged coordinates survive a fresh frontend session and reach native startup unchanged', async t => {
  const globals = ['document', 'localStorage', 'requestAnimationFrame', 'matchMedia', 'window'];
  const previous = globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => previous.forEach(([key, descriptor]) => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }));
  const first = await session();
  const pointer = { button: 0, pointerId: 1, clientX: 5, clientY: 5, target: { closest: () => null } };
  first.elements.bubble.handlers.pointerdown(pointer);
  first.elements.bubble.handlers.pointermove({ ...pointer, clientX: 20 });
  assert.equal(first.calls.filter(call => call.command === 'drag').length, 1);
  const corner = { x: 2600, y: 100 };
  first.moved(corner);
  first.elements.bubble.handlers.pointerup();
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(JSON.parse(first.stored.get('todoball.ball.position')), corner);

  // Replace the page/native adapter; only the serialized fake storage survives.
  const second = await session(new Map(first.stored));
  assert.deepEqual(second.calls.find(call => call.command === 'shell_ready').args.saved, corner);
  assert.deepEqual(JSON.parse(second.stored.get('todoball.ball.position')), corner);
});
