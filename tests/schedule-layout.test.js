import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDayEvents } from '../src/schedule/layout.js';

const options = { start: 0, end: 1440, availableWidth: 240 };
const event = (id, start, end) => ({ id, start, end });
const overlap = (a, b) => a.start < b.end && b.start < a.end;

test('separate and touching events use full width without false overlap', () => {
  const result = layoutDayEvents([event('a', 540, 600), event('b', 600, 660), event('c', 720, 780)], options);
  assert.equal(result.width, 240);
  for (const item of result.events) {
    assert.equal(item.column, 0);
    assert.equal(item.columns, 1);
    assert.equal(item.width, 240);
    assert.equal(item.left, 0);
  }
});

test('a chain of intersections shares a two-column group and reuses released columns', () => {
  const result = layoutDayEvents([event('a', 540, 600), event('b', 570, 630), event('c', 600, 660)], options);
  assert.deepEqual(result.events.map(item => [item.id, item.column, item.columns]), [
    ['a', 0, 2], ['b', 1, 2], ['c', 0, 2],
  ]);
  assert.ok(result.events.every(item => item.width === 118));
  assert.equal(result.events[1].left, 122);
});

test('contained and same-start events get minimal, deterministic columns', () => {
  const input = [event('short-b', 600, 630), event('later', 630, 660), event('long', 540, 780), event('short-a', 600, 630)];
  const result = layoutDayEvents(input, { ...options, availableWidth: 300 });
  assert.deepEqual(result.events.map(item => [item.id, item.column, item.columns]), [
    ['long', 0, 3], ['short-a', 1, 3], ['short-b', 2, 3], ['later', 1, 3],
  ]);
  assert.deepEqual(layoutDayEvents([...input].reverse(), { ...options, availableWidth: 300 }), result);
});

test('columns shrink to their minimum before requiring scroll; other groups stay viewport-wide', () => {
  const input = Array.from({ length: 5 }, (_, index) => event(`overlap-${index}`, 540, 600));
  input.push(event('separate', 660, 720));
  const result = layoutDayEvents(input, { ...options, availableWidth: 300 });
  assert.equal(result.width, 376);
  assert.ok(result.events.slice(0, 5).every(item => item.width === 72 && item.columns === 5));
  assert.equal(result.events[4].left + result.events[4].width, 376);
  assert.equal(result.events[5].width, 300);
  assert.equal(result.events[5].columns, 1);
  const fit = layoutDayEvents(input.slice(0, 4), { ...options, availableWidth: 300 });
  assert.equal(fit.width, 300);
  assert.ok(fit.events.every(item => item.width === 72));
});

test('cross-day events clip visually but retain their original timestamps for details', () => {
  const result = layoutDayEvents([
    event('before', -20, 0), event('into-day', -60, 60), event('all-day', -1, 1441),
    event('out-of-day', 1380, 1500), event('after', 1440, 1500),
  ], options);
  assert.deepEqual(result.events.map(item => item.id), ['all-day', 'into-day', 'out-of-day']);
  const into = result.events.find(item => item.id === 'into-day');
  assert.equal(into.start, -60);
  assert.equal(into.top, 0);
  assert.equal(into.height, 60 / 1440);
  assert.equal(into.clippedStart, true);
  assert.equal(into.clippedEnd, false);
  const out = result.events.find(item => item.id === 'out-of-day');
  assert.equal(out.end, 1500);
  assert.equal(out.height, 60 / 1440);
  assert.equal(out.clippedEnd, true);
  assert.equal(result.events[0].height, 1);
});

test('invalid inputs and hidden-view widths cannot create invalid positions', () => {
  const invalid = [null, {}, event('', 1, 2), event(null, 1, 2), event('reversed', 4, 3),
    event('zero', 1, 1), event('nan', NaN, 4), event('infinite', 1, Infinity), event('string', '1', 4)];
  assert.deepEqual(layoutDayEvents(invalid, options), { events: [], width: 240 });
  assert.deepEqual(layoutDayEvents(null, options), { events: [], width: 240 });
  for (const badRange of [{ start: 4, end: 3 }, { start: 0, end: 0 }, { start: NaN, end: 5 }]) {
    assert.deepEqual(layoutDayEvents([event('a', 1, 2)], { ...options, ...badRange }), { events: [], width: 240 });
  }
  for (const availableWidth of [0, -1, NaN, undefined]) {
    const result = layoutDayEvents([event('a', 1, 2)], { ...options, availableWidth });
    assert.equal(result.width, 72);
    assert.equal(result.events[0].width, 72);
  }
  const sized = layoutDayEvents([event('a', 1, 3), event('b', 2, 4)], { ...options, availableWidth: 0, minWidth: 90, gap: 6 });
  assert.equal(sized.width, 186);
});

test('an irregular set never overlaps horizontally for simultaneous events, or mutates its input', () => {
  const input = Array.from({ length: 80 }, (_, index) => Object.freeze(event(`event-${index}`, (index * 137) % 1200, (index * 137) % 1200 + 20 + (index * 23) % 200)));
  const snapshot = JSON.stringify(input);
  Object.freeze(input);
  const result = layoutDayEvents(input, options);
  assert.equal(JSON.stringify(input), snapshot);
  for (const [index, a] of result.events.entries()) {
    assert.ok(a.width >= 72 - 1e-9);
    assert.ok(a.top >= 0 && a.height > 0 && a.top + a.height <= 1 + 1e-9);
    assert.ok(a.left >= 0 && a.left + a.width <= result.width + 1e-9);
    for (const b of result.events.slice(index + 1)) {
      if (overlap(a, b)) {
        assert.ok(a.left + a.width <= b.left + 1e-9 || b.left + b.width <= a.left + 1e-9,
          `${a.id} and ${b.id} overlap in both time and space`);
      }
    }
  }
});
