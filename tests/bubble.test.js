import test from 'node:test';
import assert from 'node:assert/strict';
import { createBubble } from '../src/shell/bubble.js';

function fixture() {
  const nodes = Object.fromEntries(['.bubble-caption', '.bubble-value', '.bubble-alert'].map(key => [key, { textContent: '', hidden: false }]));
  const button = {
    dataset: {}, attributes: {},
    classList: { toggle() {} },
    style: { setProperty(name, value) { this[name] = value; } },
    querySelector: name => nodes[name],
    setAttribute(name, value) { this.attributes[name] = value; },
  };
  const bubble = createBubble(button, { classList: { toggle() {} } });
  return { bubble, button, nodes };
}
test('completed / todo counts cannot overwrite an active timer, and return after reset', () => {
  const { bubble, button, nodes } = fixture();
  bubble.updateTimer({ finished: false, display: { kind: 'countdown', status: 'running', label: '00:30', caption: '倒计时', description: '倒计时 00:00:30', progress: .5 } });
  bubble.updateCount({ done: 3, count: 7, due: true });
  assert.equal(nodes['.bubble-value'].textContent, '00:30');
  assert.equal(button.style['--timer-progress'], '50');
  assert.match(button.attributes['aria-label'], /3 条已完成 \/ 7 条待办/);
  bubble.updateTimer({ finished: false, display: null });
  assert.equal(nodes['.bubble-value'].textContent, '3 / 7');
});
test('empty and fully completed lists keep both counts visible', () => {
  const { bubble, nodes } = fixture();
  assert.equal(nodes['.bubble-value'].textContent, '0 / 0');
  bubble.updateCount({ done: 4, count: 0, due: false });
  assert.equal(nodes['.bubble-value'].textContent, '4 / 0');
});
test('large counts use compact labels while accessible labels retain exact numbers', () => {
  const { bubble, button, nodes } = fixture();
  bubble.updateCount({ done: 125, count: 300, due: false });
  assert.equal(nodes['.bubble-value'].textContent, '99+ / 99+');
  assert.match(button.attributes['aria-label'], /125 条已完成 \/ 300 条待办/);
});
test('long timers keep hours legible on a separate line and include pause state', () => {
  const { bubble, nodes } = fixture();
  bubble.updateTimer({ finished: false, display: { kind: 'stopwatch', status: 'paused', label: '25:12:34', caption: '已暂停', description: '正计时 25:12:34，已暂停', progress: .5 } });
  assert.equal(nodes['.bubble-caption'].textContent, '25时·停');
  assert.equal(nodes['.bubble-value'].textContent, '12:34');
});
