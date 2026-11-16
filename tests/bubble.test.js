import { setLanguage } from '../src/i18n/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBubble } from '../src/shell/bubble.js';

function fixture() {
  const nodes = Object.fromEntries(['.bubble-caption', '.bubble-value', '.bubble-alert', '.bubble-counts', '.bubble-done', '.bubble-total'].map(key => [key, { textContent: '', hidden: false }]));
  const button = {
    dataset: {}, attributes: {},
    classList: { values: new Set(), toggle(name, enabled) { if (enabled) this.values.add(name); else this.values.delete(name); }, contains(name) { return this.values.has(name); } },
    style: { setProperty(name, value) { this[name] = value; } },
    querySelector: name => nodes[name],
    setAttribute(name, value) { this.attributes[name] = value; },
  };
  const bubble = createBubble(button, { classList: { toggle() {} } });
  return { bubble, button, nodes };
}
test('timer ticks update the time without rewriting the hovered tooltip', () => {
  const { bubble, button, nodes } = fixture();
  const display = { kind: 'stopwatch', status: 'running', taskName: 'Synthetic title', label: '00:01', description: '正计时 00:00:01', progress: .01 };
  bubble.updateTimer({ finished: false, display });
  const title = button.title;
  let writes = 0;
  Object.defineProperty(button, 'title', { get: () => title, set: () => { writes++; }, configurable: true });
  bubble.updateTimer({ finished: false, display: { ...display, label: '00:02', description: '正计时 00:00:02', progress: .02 } });
  assert.equal(nodes['.bubble-value'].textContent, '00:02');
  assert.match(button.attributes['aria-label'], /00:00:02/);
  assert.equal(writes, 0);
  bubble.updateTimer({ finished: false, display: { ...display, status: 'paused' } });
  assert.equal(writes, 1, 'a state change still updates the tooltip');
});
test('completed / total counts cannot overwrite an active timer, and return after reset', () => {
  const { bubble, button, nodes } = fixture();
  bubble.updateTimer({ finished: false, display: { kind: 'countdown', status: 'running', label: '00:30', caption: '倒计时', description: '倒计时 00:00:30', progress: .5 } });
  bubble.updateCount({ done: 3, count: 7, due: true });
  assert.equal(nodes['.bubble-value'].textContent, '00:30');
  assert.equal(nodes['.bubble-value'].hidden, false);
  assert.equal(nodes['.bubble-counts'].hidden, true);
  assert.equal(button.style['--timer-progress'], '50');
  assert.match(button.attributes['aria-label'], /3 条已完成 \/ 共 10 条/);
  bubble.updateTimer({ finished: false, display: null });
  assert.equal(nodes['.bubble-value'].hidden, true);
  assert.equal(nodes['.bubble-counts'].hidden, false);
  assert.equal(nodes['.bubble-done'].textContent, '3');
  assert.equal(nodes['.bubble-total'].textContent, '10');
});
test('only an empty total shows #; unfinished and fully completed lists show fractions', () => {
  const { bubble, nodes } = fixture();
  assert.equal(nodes['.bubble-value'].textContent, '#');
  assert.equal(nodes['.bubble-value'].hidden, false);
  assert.equal(nodes['.bubble-counts'].hidden, true);
  bubble.updateCount({ done: 0, count: 3, due: false });
  assert.equal(nodes['.bubble-done'].textContent, '0');
  assert.equal(nodes['.bubble-total'].textContent, '3');
  assert.equal(nodes['.bubble-counts'].hidden, false);
  assert.equal(nodes['.bubble-value'].hidden, true);
  bubble.updateCount({ done: 4, count: 0, due: false });
  assert.equal(nodes['.bubble-done'].textContent, '4');
  assert.equal(nodes['.bubble-total'].textContent, '4');
  assert.equal(nodes['.bubble-counts'].hidden, false);
  bubble.updateCount({ done: 0, count: 0, due: false });
  assert.equal(nodes['.bubble-value'].textContent, '#');
  assert.equal(nodes['.bubble-counts'].hidden, true);
});
test('large counts use compact labels while accessible labels retain exact numbers', () => {
  const { bubble, button, nodes } = fixture();
  bubble.updateCount({ done: 125, count: 300, due: false });
  assert.equal(nodes['.bubble-done'].textContent, '99+');
  assert.equal(nodes['.bubble-total'].textContent, '99+');
  assert.match(button.attributes['aria-label'], /125 条已完成 \/ 共 425 条/);
  bubble.updateCount({ done: 50, count: 50, due: false });
  assert.equal(nodes['.bubble-done'].textContent, '50');
  assert.equal(nodes['.bubble-total'].textContent, '99+');
});
test('completing a task keeps the total stable and an active timer still overrides an empty list', () => {
  const { bubble, nodes } = fixture();
  bubble.updateCount({ done: 1, count: 2, due: false });
  assert.equal(nodes['.bubble-total'].textContent, '3');
  bubble.updateCount({ done: 2, count: 1, due: false });
  assert.equal(nodes['.bubble-done'].textContent, '2');
  assert.equal(nodes['.bubble-total'].textContent, '3');
  bubble.updateCount({ done: 0, count: 0, due: false });
  bubble.updateTimer({ finished: false, display: { kind: 'stopwatch', status: 'running', label: '00:05', caption: '正计时', description: '正计时 00:00:05', progress: .01 } });
  assert.equal(nodes['.bubble-value'].textContent, '00:05');
  assert.equal(nodes['.bubble-value'].hidden, false);
  assert.equal(nodes['.bubble-counts'].hidden, true);
  bubble.updateTimer({ finished: false, display: null });
  assert.equal(nodes['.bubble-value'].textContent, '#');
});
test('long timers keep their full time visible alongside a task and include pause state', () => {
  const { bubble, nodes } = fixture();
  bubble.updateTimer({ finished: false, display: { kind: 'stopwatch', status: 'paused', label: '25:12:34', taskName: '写作', caption: '已暂停', description: '正计时 25:12:34，已暂停', progress: .5 } });
  assert.equal(nodes['.bubble-caption'].textContent, '写作');
  assert.equal(nodes['.bubble-value'].textContent, '25:12:34');
});
test('timer capsule shows task text safely, falls back to its timer name and marks unread completion', () => {
  const { bubble, button, nodes } = fixture();
  const display = { kind: 'countdown', status: 'running', label: '25:00', taskName: '<img src=x>', caption: '倒计时', description: '倒计时 00:25:00', progress: .25 };
  bubble.updateTimer({ finished: false, display });
  assert.equal(nodes['.bubble-caption'].textContent, '<img src=x>');
  assert.match(button.attributes['aria-label'], /<img src=x>/);
  bubble.updateTimer({ finished: false, display: { ...display, taskName: '', status: 'paused', caption: '已暂停' } });
  assert.equal(nodes['.bubble-caption'].textContent, '倒计时');
  assert.equal(button.classList.contains('timer-paused'), true);
  bubble.updateTimer({ finished: true, display: { ...display, status: 'finished', label: '00:00' } });
  assert.equal(button.classList.contains('timer-complete'), true);
  assert.equal(button.classList.contains('has-timer'), true);
});

// These assertions verify Chinese labels independently of the host system locale.
test.beforeEach(() => setLanguage('zh'));
