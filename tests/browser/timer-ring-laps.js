import { initialTimers, changeClock } from '../../src/timer/model.js';
import { timerPresentation } from '../../src/timer/presentation.js';
import { createTimerView } from '../../src/timer/view.js';
import { createBubble } from '../../src/shell/bubble.js';
import { collapsedSurface, collapsedGeometry } from '../../src/shell/geometry.js';

const root = document.querySelector('#timer-page');
const overlay = document.querySelector('#timer-overlay');
const host = document.querySelector('#capsule');
const button = host.querySelector('button');
Object.assign(host.style, collapsedSurface(collapsedGeometry({})));
const view = createTimerView(root), bubble = createBubble(button, host);
const stroke = (root, selector) => getComputedStyle(root.querySelector(selector)).stroke;
const results = [];
const first = 'rgb(73, 220, 131)', second = 'rgb(128, 187, 255)';

for (const theme of ['light', 'dark']) {
  document.documentElement.dataset.theme = theme;
  for (const [minutes, foreground, background] of [
    [15, first, null], [30, second, first], [45, second, first],
    [60, first, second], [61 + 38 / 60, first, second], [90, second, first],
  ]) {
    const state = changeClock(initialTimers(), 'stopwatch', 'start', 1000);
    const now = 1000 + minutes * 60000;
    view.render(state, now);
    bubble.updateTimer({ display: timerPresentation(state, now), finished: false });
    results.push({ theme, minutes, passed:
      stroke(root, '.timer-ring-progress') === foreground &&
      stroke(button, '.bubble-ring-value') === foreground &&
      (!background || stroke(root, '.timer-ring-track') === background && stroke(button, '.bubble-ring-track') === background),
    });
  }
  for (const minutes of [45, 75]) {
    const state = changeClock(initialTimers(), 'stopwatch', 'start', 1000);
    state.stopwatch.stopPoint = { elapsedMs: 40 * 60000, notified: true, notificationId: 'stop-point:fixture' };
    const now = 1000 + minutes * 60000;
    view.render(state, now);
    bubble.updateTimer({ display: timerPresentation(state, now), finished: false });
    results.push({ theme, minutes, attention: true, passed:
      stroke(root, '.timer-ring-progress') === 'rgb(246, 206, 113)' &&
      stroke(button, '.bubble-ring-value') === 'rgb(39, 37, 31)',
    });
  }
  const countdown = changeClock(initialTimers(), 'countdown', 'start', 1000, 'countdown:fixture');
  countdown.mode = 'countdown';
  view.render(countdown, 301000);
  bubble.updateTimer({ display: timerPresentation(countdown, 301000), finished: false });
  results.push({ theme, countdown: true, passed:
    stroke(root, '.timer-ring-progress') === 'rgb(114, 211, 255)' &&
    stroke(button, '.bubble-ring-value') === 'rgb(255, 255, 255)' &&
    ![first, second].includes(stroke(root, '.timer-ring-track')) &&
    ![first, second].includes(stroke(button, '.bubble-ring-track')),
  });
}
// Leave the originally reported 1:01:38 case visible for visual acceptance.
const example = changeClock(initialTimers(), 'stopwatch', 'start', 1000);
view.render(example, 3699000);
bubble.updateTimer({ display: timerPresentation(example, 3699000), finished: false });
document.querySelector('#result').textContent = JSON.stringify({ passed: results.every(result => result.passed), results }, null, 2);
document.documentElement.dataset.testPassed = String(results.every(result => result.passed));
