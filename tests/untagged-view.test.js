import test from 'node:test';
import assert from 'node:assert/strict';
import { newItem, viewText, NO_TAG } from '../src/core.js';

test('text views display Ideas without changing stored or custom tags', () => {
  const data = { version: 1, items: [newItem({ text: 'An idea' }), newItem({ text: 'Custom', tag: '其他项目' })] };
  const before = JSON.stringify(data);
  const view = viewText(data);
  assert.ok(view.includes('【想法】'));
  assert.ok(view.includes('【其他项目】'));
  assert.ok(!view.includes('【其他】'));
  assert.equal(data.items[0].tag, NO_TAG);
  assert.equal(JSON.stringify(data), before);
});
