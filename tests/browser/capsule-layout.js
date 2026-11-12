import { createBubble } from '../../src/shell/bubble.js';
import { collapsedSurface, collapsedGeometry } from '../../src/shell/geometry.js';

const results = [];
for (const kind of ['stopwatch', 'countdown']) {
  for (const actions of [false, true]) {
    const wrapper = document.createElement('div'); wrapper.className = 'case';
    const host = document.createElement('div'); host.className = `shell${actions ? ' has-stop-actions' : ''}`;
    host.dataset.mode = 'collapsed'; Object.assign(host.style, collapsedSurface(collapsedGeometry({})));
    const button = document.createElement('button'); button.className = 'bubble';
    host.append(button); wrapper.append(host); document.querySelector('#cases').append(wrapper);
    createBubble(button, host).updateTimer({ display: { kind, status: 'running', label: '123:45:56', taskName: 'A long unbroken title '.repeat(20), progress: .4 } });
    const caption = button.querySelector('.bubble-caption'), value = button.querySelector('.bubble-value');
    const box = button.getBoundingClientRect(), time = value.getBoundingClientRect();
    results.push({ kind, actions, timeVisible: time.left >= box.left && time.right <= box.right - (actions ? 70 : 0), titleTruncated: caption.scrollWidth > caption.clientWidth, captionWidth: caption.clientWidth });
  }
}
document.querySelector('#result').textContent = JSON.stringify({ passed: results.every(result => result.timeVisible && result.titleTruncated), results }, null, 2);
