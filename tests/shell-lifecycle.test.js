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
    focus() {}, removeAttribute() {}, setPointerCapture() {},
    matches() { return false; },
    querySelector() { return { textContent: "", hidden: false }; },
    animations: [],
    animate(frames) { this.animations.push(frames); return { finished: Promise.resolve(), cancel() {} }; },
  };
}
async function setup(failCommand, onTimerOpen = () => {}, stopActions = {}, startup = {}) {
  const elements = Object.fromEntries(['shell', 'card', 'bubble', 'quick-capture', 'collapse', 'minimize', 'header', '#timer-overlay .overlay-heading'].map((id) => [id, element()]));
  elements.shell.dataset.mode = 'collapsed';
  const events = {};
  const calls = [];
  let fail = failCommand;
  let hold = null;
  globalThis.document = {
    getElementById: (id) => elements[id], querySelector: (id) => elements[id],
    querySelectorAll: () => [], addEventListener() {}, createElement: element,
    body: { classList: { contains: () => false, remove() {} } },
  };
  const stored = new Map(startup.saved ? [['todoball.ball.position', JSON.stringify(startup.saved)]] : []);
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  globalThis.requestAnimationFrame = (fn) => queueMicrotask(fn);
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.getComputedStyle = node => ({ backgroundColor: node === elements.bubble ? 'rgb(37, 37, 37)' : 'rgb(255, 255, 255)' });
  globalThis.window = { __TAURI__: {
    window: { getCurrentWindow: () => ({ onMoved: async fn => {
      events.moved = fn;
      if (startup.move) fn({ payload: startup.move });
    }, startDragging: async () => { calls.push({ command: 'drag' }); } }) },
    event: { listen: async (name, fn) => { events[name] = fn; } },
    core: { invoke: async (command, args) => {
      calls.push({ command, args });
      if (hold?.command === command) { const blocked = hold; hold = null; blocked.enter(); await blocked.promise; }
      if (command === fail) { fail = null; throw new Error('Injected native failure'); }
      if (command === 'plan_shell') return startup.planBox ?? { x: 200, y: 60, width: 340, height: 500 };
      return { x: 800, y: 300 };
    } },
  } };
  const shell = createShell({ isPinned: () => false, onExpanded() {}, onTimerOpen, ...stopActions });
  await shell.ready();
  const request = (expanded) => events['shell-request']({ payload: expanded });
  const settled = async () => {
    for (let i = 0; i < 50 && elements.shell.dataset.busy; i++) await new Promise(setImmediate);
    assert.equal(elements.shell.dataset.busy, undefined, 'transition must settle');
  };
  return { shell, elements, calls, request, stored, move: payload => events.moved({ payload }), capture: generation => events['capture-request']({ payload: generation }), settled, failNext(command) { fail = command; },
    holdNext(command) { let release, enter; const entered = new Promise(resolve => { enter = resolve; }); const promise = new Promise(resolve => { release = resolve; }); hold = { command, enter, promise }; return { entered, release }; } };
}
for (const saved of [null, { x: 2620, y: 98 }]) {
  test(`startup native centering cannot replace ${saved ? 'the saved position' : 'the fresh-install placement'}`, async () => {
    const f = await setup(undefined, undefined, {}, { saved, move: { x: 1400, y: 850 } });
    assert.deepEqual(f.calls.find(call => call.command === 'shell_ready').args.saved, saved);
    f.move({ x: 2400, y: 160 });
    assert.deepEqual(JSON.parse(f.stored.get('todoball.ball.position')), { x: 2400, y: 160 });
  });
}
test('focus heading starts native dragging while its action buttons remain clickable', async () => {
  const { elements, calls } = await setup();
  const heading = elements['#timer-overlay .overlay-heading'];
  assert.equal(typeof heading.handlers.pointerdown, 'function');
  const event = { button: 0, pointerId: 1, clientX: 5, clientY: 5, target: { closest: () => null } };
  heading.handlers.pointerdown(event);
  heading.handlers.pointermove({ ...event, clientX: 15 });
  assert.equal(calls.filter(call => call.command === 'drag').length, 1);
  heading.handlers.pointerup();
  await Promise.resolve(); await Promise.resolve();
  const button = { closest: selector => selector.includes('button') ? button : null };
  heading.handlers.pointerdown({ ...event, target: button });
  heading.handlers.pointermove({ ...event, clientX: 25 });
  assert.equal(calls.filter(call => call.command === 'drag').length, 1);
});
test('timer panel and capsule fade as whole surfaces around the hidden native resize', async () => {
  const f = await setup();
  const { shell: host, card, bubble } = f.elements;
  f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:02' } });
  await f.settled();
  f.request(true); await f.settled();
  const before = host.animations.length;
  const resize = f.holdNext('finish_shell');
  f.shell.collapse(); await resize.entered;
  try {
    assert.equal(host.style.opacity, '0', 'native resize must happen with the whole surface hidden');
    assert.equal(host.dataset.mode, 'collapsed', 'due outline must already apply');
    assert.equal(card.style.visibility, 'hidden');
    assert.deepEqual(host.animations.slice(before), [[{ opacity: 1 }, { opacity: 0 }]]);
  } finally { resize.release(); await f.settled(); }
  assert.deepEqual(host.animations.at(-1), [{ opacity: 0 }, { opacity: 1 }]);
  assert.equal(bubble.style.opacity, '1');
});

test('Windows timer capsule stays hidden after native finish until the WebView reaches its target size', async () => {
  const f = await setup();
  const viewport = new EventTarget();
  Object.assign(window, {
    navigator: { userAgent: 'Windows NT' }, innerWidth: 340, innerHeight: 500,
    addEventListener: viewport.addEventListener.bind(viewport),
    removeEventListener: viewport.removeEventListener.bind(viewport),
  });
  f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:02' } });
  await f.settled(); f.request(true); await f.settled();
  f.shell.collapse();
  await new Promise(setImmediate);
  assert.equal(f.elements.shell.style.opacity, '0');
  viewport.dispatchEvent(new Event('resize'));
  await new Promise(setImmediate);
  assert.equal(f.elements.shell.style.opacity, '0');
  Object.assign(window, { innerWidth: 280, innerHeight: 56 });
  viewport.dispatchEvent(new Event('resize'));
  await f.settled();
  assert.equal(f.elements.shell.style.opacity, '');
});

test('capture collapse keeps a final-size capsule and opaque base through native resize', async () => {
  const f = await setup();
  f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:02', description: 'Synthetic timer' } });
  await f.settled();
  f.capture(1);
  await f.settled();
  const resize = f.holdNext('finish_shell');
  f.shell.closeCapture({ saved: true });
  await resize.entered;
  try {
    assert.equal(f.elements.bubble.style.width, '266px', 'visible text must not follow the changing panel width');
    assert.equal(f.elements.bubble.style.height, '42px', 'text and ring must share the final capsule height from the first visible frame');
    assert.equal(f.elements.shell.style.backgroundColor, 'rgb(37, 37, 37)');
    const morph = f.elements.shell.animations.at(-1);
    assert.ok(morph.every(frame => !('backgroundColor' in frame)), 'do not cancel an animated background at the native resize boundary');
  } finally { resize.release(); await f.settled(); }
  assert.equal(f.elements.shell.style.backgroundColor, 'rgb(37, 37, 37)', 'native resize must not coincide with clearing its opaque base');
  assert.equal(f.elements.bubble.style.width, '');
  assert.equal(f.elements.bubble.style.height, '');
  const opening = f.holdNext('prepare_shell');
  f.request(true); await opening.entered;
  try { assert.equal(f.elements.shell.style.backgroundColor, '', 'theme is restored before the transparent card begins fading in'); }
  finally { opening.release(); await f.settled(); }
});

// Resolve the viewport-relative CSS coordinate at the two sides of a native
// resize. A resolved IPC promise need not mean AppKit has applied its frame yet.
function surfaceOffset(expression, viewportExtent) {
  if (expression.startsWith('max(6px, ')) return Math.max(6, surfaceOffset(expression.slice(9, -1), viewportExtent));
  const match = /^calc\(\(100% - ([\d.]+)px\) \* ([\d.]+) \+ ([\d.]+)px\)$/.exec(expression);
  assert.ok(match, `expected a viewport-relative surface coordinate: ${expression}`);
  return (viewportExtent - Number(match[1])) * Number(match[2]) + Number(match[3]);
}
for (const quickCapture of [false, true]) {
  for (const timer of [false, true]) {
    test(`${quickCapture ? 'capture' : 'panel'} to ${timer ? 'capsule' : 'ball'} stays anchored when native finish returns before resizing`, async () => {
      const size = { width: timer ? 280 : 56, height: 56 };
      const viewport = { width: 360, height: quickCapture ? 80 : 620 };
      const offset = { x: viewport.width - size.width, y: viewport.height - size.height };
      const f = await setup(undefined, undefined, {}, { planBox: { ...viewport, ...offset } });
      if (timer) { f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:02' } }); await f.settled(); }
      if (quickCapture) f.capture(1); else f.request(true);
      await f.settled();
      const finish = f.holdNext('finish_shell');
      if (quickCapture) f.shell.closeCapture(); else f.shell.collapse();
      await finish.entered;
      const before = { x: surfaceOffset(f.elements.shell.style.left, viewport.width), y: surfaceOffset(f.elements.shell.style.top, viewport.height) };
      finish.release(); await f.settled();
      // Keep the old native viewport after IPC resolves. The visible surface
      // must not jump toward the panel origin before the queued resize/move.
      assert.deepEqual({ x: surfaceOffset(f.elements.shell.style.left, viewport.width), y: surfaceOffset(f.elements.shell.style.top, viewport.height) }, before);
      // Once resize + move have applied, its screen position stays unchanged.
      assert.deepEqual({ x: offset.x + surfaceOffset(f.elements.shell.style.left, size.width), y: offset.y + surfaceOffset(f.elements.shell.style.top, size.height) }, before);
    });
  }
}

test('a retained collapsed anchor stays inside a viewport smaller than its nominal size', async () => {
  const f = await setup(undefined, undefined, {}, { planBox: { x: 80, y: 564, width: 360, height: 620 } });
  f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:02' } }); await f.settled();
  f.request(true); await f.settled();
  f.shell.collapse(); await f.settled();
  assert.equal(surfaceOffset(f.elements.shell.style.left, 240), 6, 'narrow work area must not move the capsule outside its window');
  assert.equal(surfaceOffset(f.elements.shell.style.top, 48), 6, 'short work area must retain its inset');
});
test('a capsule closed in a narrow viewport regains its nominal width when space returns', async () => {
  const f = await setup(undefined, undefined, {}, { planBox: { x: 0, y: 24, width: 240, height: 80 } });
  f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:02' } }); await f.settled();
  f.request(true); await f.settled();
  f.shell.collapse(); await f.settled();
  // The shell's existing CSS max-width fits the current window; its inline
  // width must still allow recovery when a native/preview work area grows.
  assert.equal(Math.min(parseFloat(f.elements.shell.style.width), 240 - 12), 228);
  assert.equal(Math.min(parseFloat(f.elements.shell.style.width), 280 - 12), 268);
  assert.equal(surfaceOffset(f.elements.shell.style.left, 280), 6);
});

test('rejecting native capture while interaction is locked releases its temporary presentation without restoring focus', async () => {
  const { capture, calls, settled } = await setup(undefined, () => {}, { isInteractionLocked: () => true });
  capture(14); await settled();
  assert.deepEqual(calls.at(-1), { command: 'finish_capture', args: { restore: false, generation: 14 } });
  assert.ok(!calls.some(call => call.command === 'plan_shell'));
});
test('independent native capture messages leave the ordinary ball window untouched', async () => {
  const { capture, calls, elements, settled } = await setup();
  const initial = calls.length;
  capture({ surface: 'detached', generation: 4, phase: 'open' });
  await settled();
  assert.equal(calls.length, initial);
  assert.equal(elements.shell.dataset.mode, 'collapsed');
  assert.equal(elements['quick-capture'].style.visibility, undefined);
});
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

test('capsule stop actions stay collapsed, extend without resizing, and end restores the ball', async () => {
  const opened = [], actions = [];
  const reached = { kind: 'stopwatch', status: 'running', label: '40:00', progress: 1, stopPointReached: true };
  const f = await setup(undefined, kind => opened.push(kind), {
    onStopPointExtend() { actions.push('extend'); f.shell.updateTimer({ display: { ...reached, stopPointReached: false } }); },
    onStopPointEnd() { actions.push('end'); f.shell.updateTimer({ display: null }); },
  });
  f.shell.updateTimer({ display: reached }); await f.settled();
  const group = f.elements.shell.children.find(child => child.className === 'capsule-actions');
  const [extend, end] = group.children;
  const before = f.calls.length;
  extend.handlers.pointerdown({}); extend.handlers.click({});
  await f.settled();
  assert.deepEqual(actions, ['extend']);
  assert.equal(f.calls.length, before, 'extension must not start a native transition');
  assert.equal(group.hidden, true);
  f.shell.updateTimer({ display: reached });
  end.handlers.click({}); await f.settled();
  assert.deepEqual(actions, ['extend', 'end']);
  assert.deepEqual(opened, [], 'neither action should open the focus page');
  assert.equal(f.elements.shell.dataset.mode, 'collapsed');
  assert.equal(f.elements.shell.style.width, '44px');
  assert.deepEqual(f.calls.at(-1).args.geometry, { width: 56, height: 56 });
});

test('capsule stop actions cannot run while opening, expanded, or minimized', async () => {
  const actions = [];
  const f = await setup(undefined, undefined, { onStopPointExtend: () => actions.push('extend'), onStopPointEnd: () => actions.push('end') });
  f.shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '40:00', stopPointReached: true } });
  await f.settled();
  const group = f.elements.shell.children.find(child => child.className === 'capsule-actions');
  const tryActions = () => group.children.forEach(button => button.handlers.click({}));
  const opening = f.holdNext('plan_shell');
  f.request(true); await opening.entered;
  assert.equal(group.hidden, true); tryActions();
  opening.release(); await f.settled();
  assert.equal(group.hidden, true); tryActions();
  f.request(false); await f.settled();
  assert.equal(group.hidden, false);
  f.shell.minimize(); await f.settled();
  assert.equal(group.hidden, true); tryActions();
  assert.deepEqual(actions, []);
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

test('minimize hides the expanded window without collapsing it or changing timer data', async () => {
  const { shell, elements, calls, request, settled } = await setup();
  request(true); await settled();
  const before = calls.length;
  shell.minimize(); await settled();
  assert.deepEqual(calls.slice(before), [{ command: 'set_minimized', args: { minimized: true } }]);
  assert.equal(elements.shell.dataset.mode, 'expanded');
  assert.equal(elements.shell.dataset.minimized, 'true');
  shell.updateTimer({ display: { kind: 'countdown', status: 'running', label: '24:59', description: '倒计时', progress: .1 } });
  shell.collapse(); await settled();
  assert.equal(calls.length, before + 1, 'hidden timer and collapse updates must not resize or show the native window');
  request(true); await settled();
  assert.deepEqual(calls.at(-1), { command: 'set_minimized', args: { minimized: false } });
  assert.equal(elements.shell.dataset.minimized, undefined);
  assert.equal(elements.shell.dataset.mode, 'expanded');
});

test('minimize waits for an opening transition and a later restore request wins', async () => {
  const { shell, elements, calls, request, settled } = await setup();
  request(true); shell.minimize(); await settled();
  assert.equal(elements.shell.dataset.minimized, 'true');
  assert.deepEqual(calls.at(-1), { command: 'set_minimized', args: { minimized: true } });
  request(true); shell.minimize(); request(true); await settled();
  assert.equal(elements.shell.dataset.minimized, undefined);
  assert.equal(elements.shell.dataset.mode, 'expanded');
});

test('a failed minimize leaves the card usable and permits retry without resetting the shell', async () => {
  const { shell, elements, calls, request, settled } = await setup('set_minimized');
  request(true); await settled();
  const log = console.error; console.error = () => {};
  try { shell.minimize(); await settled(); } finally { console.error = log; }
  assert.equal(elements.shell.dataset.mode, 'expanded');
  assert.equal(elements.shell.dataset.minimized, undefined);
  assert.equal(elements.card.inert, false);
  assert.equal(calls.filter(call => call.command === 'shell_ready').length, 1);
  assert.equal(elements.card.children[0].hidden, false, 'failure must be visible');
  shell.minimize(); await settled();
  assert.equal(elements.shell.dataset.minimized, 'true');
});

test('a hidden ball ignores timer geometry changes until explicitly restored', async () => {
  const { shell, elements, calls, request, settled } = await setup();
  shell.minimize(); await settled();
  const count = calls.length;
  shell.updateTimer({ display: { kind: 'stopwatch', status: 'running', label: '00:01', description: '正计时', progress: .1 } });
  await settled();
  assert.equal(calls.length, count);
  assert.equal(elements.shell.dataset.minimized, 'true');
  request(true); await settled();
  assert.equal(elements.shell.dataset.minimized, undefined);
  assert.equal(elements.shell.dataset.mode, 'expanded');
  assert.deepEqual(calls[count], { command: 'set_minimized', args: { minimized: false } });
});

test('a failed restore remains retryable through the same tray request', async () => {
  const { shell, elements, request, settled, failNext } = await setup();
  request(true); await settled(); shell.minimize(); await settled();
  failNext('set_minimized');
  const log = console.error; console.error = () => {};
  try { request(true); await settled(); } finally { console.error = log; }
  assert.equal(elements.shell.dataset.minimized, 'true');
  request(true); await settled();
  assert.equal(elements.shell.dataset.minimized, undefined);
  assert.equal(elements.shell.dataset.mode, 'expanded');
});

test('quick capture morphs the same ball without opening its timer page and returns to its live timer shape', async () => {
  const opened = [];
  const { shell, elements, calls, capture, settled } = await setup(undefined, kind => opened.push(kind));
  shell.updateTimer({ display: { kind: 'countdown', status: 'running', label: '00:20', progress: .4 } });
  await settled(); capture(); await settled();
  assert.equal(elements.shell.dataset.mode, 'capture'); assert.equal(elements.card.inert, true);
  assert.equal(elements['quick-capture'].inert, false); assert.deepEqual(opened, []);
  assert.equal(calls.findLast(call => call.command === 'plan_shell').args.capture, true);
  const before = calls.length; capture(); await settled();
  assert.equal(calls.length, before, 'pressing again focuses the same bar without another native window');
  shell.closeCapture(); await settled();
  assert.equal(elements.shell.dataset.mode, 'collapsed'); assert.equal(elements.shell.style.width, '268px');
  assert.deepEqual(calls.at(-1), { command: 'finish_capture', args: { restore: true } });
});
test('card to capture to card preserves ordinary geometry and discards the external-focus return target', async () => {
  const { elements, calls, request, capture, settled } = await setup();
  request(true); await settled(); capture(); await settled();
  assert.equal(elements.shell.dataset.mode, 'capture');
  request(true); await settled();
  assert.equal(elements.shell.dataset.mode, 'expanded'); assert.equal(elements.card.inert, false);
  assert.equal(elements['quick-capture'].inert, true);
  assert.equal(calls.findLast(call => call.command === 'plan_shell').args.capture, false);
  assert.deepEqual(calls.at(-1), { command: 'finish_capture', args: { restore: false } });
});
test('a blur-like collapse keeps a capture draft isolated and never restores external focus', async () => {
  const { elements, calls, capture, request, settled } = await setup();
  capture(); await settled(); request(false); await settled();
  assert.equal(elements.shell.dataset.mode, 'collapsed');
  assert.deepEqual(calls.at(-1), { command: 'finish_capture', args: { restore: false } });
});
test('a capture request during asynchronous focus return is drained after the old close finishes', async () => {
  const { shell, elements, calls, capture, settled, holdNext } = await setup();
  capture(1); await settled();
  const focusReturn = holdNext('finish_capture');
  shell.closeCapture(); await focusReturn.entered;
  capture(2); focusReturn.release(); await settled();
  assert.equal(elements.shell.dataset.mode, 'capture'); assert.equal(shell.captureActive(), true);
  assert.deepEqual(calls.findLast(call => call.command === 'finish_capture').args, { restore: true, generation: 1 });
  shell.closeCapture(); await settled();
  assert.deepEqual(calls.at(-1).args, { restore: true, generation: 2 });
});

test('saved capture feedback waits until the native ball transition finishes; ordinary closes do not pulse', async () => {
  const { shell, elements, capture, settled, holdNext } = await setup();
  capture(1); await settled(); shell.closeCapture(); await settled();
  assert.equal(elements.shell.classList.contains('just-saved'), false);
  capture(2); await settled();
  const closing = holdNext('finish_shell');
  shell.closeCapture({ saved: true }); await closing.entered;
  assert.equal(elements.shell.classList.contains('just-saved'), false);
  closing.release(); await settled();
  assert.equal(elements.shell.dataset.mode, 'collapsed');
  assert.equal(elements.shell.classList.contains('just-saved'), true);
  capture(3); await settled();
  assert.equal(elements.shell.classList.contains('just-saved'), false, 'opening cancels the previous pulse');
});

test('reopening capture while a saved close is pending cannot leave delayed feedback on the input', async () => {
  const { shell, elements, capture, settled, holdNext } = await setup();
  capture(1); await settled();
  const closing = holdNext('finish_shell');
  shell.closeCapture({ saved: true }); await closing.entered;
  capture(2); closing.release(); await settled();
  assert.equal(elements.shell.dataset.mode, 'capture');
  assert.equal(elements.shell.classList.contains('just-saved'), false);
  shell.closeCapture(); await settled();
  assert.equal(elements.shell.classList.contains('just-saved'), false, 'cancel must not replay the earlier success');
});

for (const hasTimer of [false, true]) {
  test(`detached saved feedback received during collapse plays after the ${hasTimer ? 'capsule' : 'ball'} settles`, async () => {
    const { shell, elements, request, settled, holdNext } = await setup();
    if (hasTimer) {
      shell.updateTimer({ finished: false, display: { kind: 'stopwatch', status: 'running', label: '00:02', description: 'Synthetic timer', progress: .1 } });
      await settled();
    }
    request(true); await settled();
    const closing = holdNext('finish_shell');
    shell.collapse(); await closing.entered;
    shell.playCaptureSaved();
    assert.equal(elements.shell.classList.contains('just-saved'), false, 'feedback waits for the collapsed surface');
    closing.release(); await settled();
    assert.equal(elements.shell.classList.contains('just-saved'), true, 'an acknowledged save must survive the in-flight collapse');
  });
}

test('saved feedback arriving during the final native focus handoff is not stranded', async () => {
  const { shell, elements, capture, settled, holdNext } = await setup();
  capture(80); await settled();
  const handoff = holdNext('finish_capture');
  shell.closeCapture(); await handoff.entered;
  shell.playCaptureSaved();
  assert.equal(elements.shell.classList.contains('just-saved'), false);
  handoff.release(); await settled();
  assert.equal(elements.shell.classList.contains('just-saved'), true);
});
