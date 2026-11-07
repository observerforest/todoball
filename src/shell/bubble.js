import { t } from '../i18n/index.js';
/**
 * Render a compact timer and its progress ring, or completed / current todo counts when idle.
 * @param {HTMLButtonElement} button Existing ball button; its click and drag bindings stay intact.
 * @param {HTMLElement} host Morphing surface carrying the overdue outline.
 * @returns {{updateTimer: (state: object) => void, updateCount: (state: {done: number, count: number, due: boolean}) => void}} Independent timer and todo display updates. Counts above 99 display as 99+; accessible labels retain the full counts.
 */
export function createBubble(button, host) {
  button.innerHTML = `
    <svg class="bubble-ring" viewBox="0 0 44 44" aria-hidden="true" focusable="false">
      <circle class="bubble-ring-track" cx="22" cy="22" r="20" />
      <circle class="bubble-ring-value" cx="22" cy="22" r="20" pathLength="100" />
    </svg>
    <span class="bubble-content" aria-hidden="true">
      <span class="bubble-caption"></span>
      <span class="bubble-value">0 / 0</span>
    </span>
    <span class="bubble-alert" aria-hidden="true" hidden>!</span>
  `;
  const caption = button.querySelector('.bubble-caption');
  const value = button.querySelector('.bubble-value');
  const alert = button.querySelector('.bubble-alert');
  let todos = { done: 0, count: 0, due: false };
  let timer = { finished: false, display: null };
  let previousDescription = '';
  function render() {
    const display = timer.display;
    button.classList.toggle('has-timer', !!display);
    button.classList.toggle('timer-paused', display?.status === 'paused');
    button.classList.toggle('timer-complete', display?.status === 'finished');
    button.dataset.timer = display?.kind || '';
    const counts = [todos.done, todos.count].map(count => count > 99 ? '99+' : String(count)).join(' / ');
    button.classList.toggle('wide-count', !display && counts.length > 7);
    const text = display?.label ?? counts;
    const parts = display ? text.split(':') : [];
    const hasHours = parts.length === 3;
    const timeText = hasHours ? parts.slice(1).join(':') : text;
    const captionText = hasHours
      ? t(display.status === 'paused' ? 'bubbleHoursPaused' : 'bubbleHours', { hours: Number(parts[0]) })
      : display?.caption || '';
    if (value.textContent !== timeText) value.textContent = timeText;
    if (caption.textContent !== captionText) caption.textContent = captionText;
    button.style.setProperty('--timer-progress', String((display?.progress ?? 0) * 100));
    alert.hidden = !timer.finished || display?.status === 'finished';
    const countLabel = t('todoCount', { done: todos.done, count: todos.count }) + (todos.due ? t('overdue') : '');
    const finishLabel = timer.finished && display?.status !== 'finished' ? t('countdownEnded') : '';
    const description = t('expand', { detail: (display ? display.description + t('separator') : '') + countLabel + finishLabel });
    if (description !== previousDescription) {
      button.setAttribute('aria-label', description);
      button.title = description + t('bubbleHelp');
      previousDescription = description;
    }
    host.classList.toggle('due', todos.due);
  }
  render();
  return {
    updateTimer(state) { timer = state; render(); },
    updateCount(state) { todos = state; render(); },
  };
}
