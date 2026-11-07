import test from 'node:test';
import assert from 'node:assert/strict';
import { createGhostLayout } from '../src/shell/ghost-layout.js';
import { createPreview } from '../src/shell/preview.js';

function layoutFixture(fitOverride) {
  let ghost = true;
  let allowed = true;
  let height = 160;
  const frames = [];
  const calls = [];
  globalThis.document = { body: { classList: { contains: () => ghost } } };
  globalThis.window = {};
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  const layout = createGhostLayout({
    card: {}, host: {}, canResize: () => allowed, measure: () => height,
    fit: async value => { calls.push(value); return fitOverride ? fitOverride(value) : { height: value }; },
    apply() {},
  });
  const settle = async () => {
    while (frames.length) frames.shift()();
    await new Promise(setImmediate);
  };
  return { layout, calls, settle, ghost: value => { ghost = value; }, height: value => { height = value; }, allowed: value => { allowed = value; } };
}

test('ghost fitting coalesces updates, follows content changes and restores on exit', async () => {
  const f = layoutFixture();
  f.layout.refresh(); f.layout.refresh();
  await f.settle();
  assert.deepEqual(f.calls, [160]);
  f.layout.refresh(); await f.settle();
  assert.deepEqual(f.calls, [160], 'same content height must not start another native resize');
  f.height(240); f.layout.refresh(); await f.settle();
  f.ghost(false); f.layout.refresh(); await f.settle();
  assert.deepEqual(f.calls, [160, 240, null]);
});

test('collapse waits for an in-flight fit before restoring normal bounds', async () => {
  let finish;
  const f = layoutFixture(value => value === null ? { height: 500 } : new Promise(resolve => { finish = resolve; }));
  f.layout.refresh(); await f.settle();
  f.allowed(false);
  const restore = f.layout.restore();
  assert.deepEqual(f.calls, [160]);
  finish({ height: 160 });
  await restore;
  assert.deepEqual(f.calls, [160, null]);
  f.layout.refresh(); await f.settle();
  assert.deepEqual(f.calls, [160, null], 'morphing cannot be resized by an observer update');
});

function previewFixture() {
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
  let frame;
  const element = () => ({
    style: {}, dataset: {}, append() {},
    get clientWidth() { return parseFloat(this.style.width) || 0; },
    get clientHeight() { return parseFloat(this.style.height) || 0; },
  });
  globalThis.document = { body: { classList: { add() {} }, append() {} }, createElement: element };
  const preview = createPreview({ before(value) { frame = value; } });
  return { preview, frame };
}

test('short and overflowing ghost content fit the screen, then restore the original ball anchor', async () => {
  const { preview, frame } = previewFixture();
  await preview.prepare(true); await preview.begin(true); await preview.finish(true);
  const original = { ...frame.style };
  assert.equal((await preview.fitGhost(160)).height, 160);
  const tall = await preview.fitGhost(1000);
  assert.equal(tall.height, 600);
  assert.equal(frame.style.top, '0px');
  const normal = await preview.fitGhost(null);
  assert.equal(normal.height, 500);
  assert.deepEqual(frame.style, original);
  await preview.finish(false);
  assert.equal(frame.style.left, '688px');
  assert.equal(frame.style.top, '272px');
});

test('restoring after the preview area shrinks keeps both panel and later ball on screen', async () => {
  const { preview, frame } = previewFixture();
  await preview.prepare(true); await preview.begin(true); await preview.finish(true);
  await preview.fitGhost(160);
  globalThis.innerWidth = 300; globalThis.innerHeight = 200;
  const normal = await preview.fitGhost(null);
  assert.equal(normal.width, 300); assert.equal(normal.height, 200);
  assert.equal(frame.style.left, '0px'); assert.equal(frame.style.top, '0px');
  await preview.finish(false);
  assert.ok(parseFloat(frame.style.left) + 56 <= 300);
  assert.ok(parseFloat(frame.style.top) + 56 <= 200);
});
