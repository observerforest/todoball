import test from 'node:test';
import assert from 'node:assert/strict';
import { BALL_SIZE, panelGeometry } from '../src/shell/geometry.js';

for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 480 }]) {
  for (const ball of [{ x: 0, y: 0 }, { x: viewport.width - BALL_SIZE, y: viewport.height - BALL_SIZE }, { x: 150, y: 180 }]) {
    test(`panel stays inside ${viewport.width}×${viewport.height} from ${ball.x},${ball.y}`, () => {
      const box = panelGeometry(ball, viewport);
      assert.ok(box.left >= 0 && box.top >= 0);
      assert.ok(box.left + box.width <= viewport.width);
      assert.ok(box.top + box.height <= viewport.height);
      assert.equal(box.left + box.x, ball.x);
      assert.equal(box.top + box.y, ball.y);
      assert.ok(box.x + BALL_SIZE <= box.width && box.y + BALL_SIZE <= box.height);
    });
  }
}
test('an old offscreen position is recovered into the visible viewport', () => {
  const box = panelGeometry({ x: 3000, y: -200 }, { width: 1440, height: 900 });
  assert.equal(box.left + box.x, 1440 - BALL_SIZE);
  assert.equal(box.top + box.y, 0);
});
