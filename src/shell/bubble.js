import { t } from '../i18n/index.js';
/**
 * Render a compact timer and its progress ring, or stacked completed / total counts when idle; an empty list shows #.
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
      <span class="bubble-value" hidden></span>
      <span class="bubble-counts">
        <span class="bubble-done">0</span>
        <span class="bubble-fraction-line"></span>
        <span class="bubble-total">0</span>
      </span>
    </span>
    <span class="bubble-alert" aria-hidden="true" hidden>!</span>
  `;
  const caption = button.querySelector('.bubble-caption');
  const value = button.querySelector('.bubble-value');
  const counts = button.querySelector('.bubble-counts');
  const done = button.querySelector('.bubble-done');
  const total = button.querySelector('.bubble-total');
  const alert = button.querySelector('.bubble-alert');
  let todos = { done: 0, count: 0, due: false };
  let timer = { finished: false, display: null };
  let previousDescription = '';
  let previousTooltip = '';
  function render() {
    const display = timer.display;
    button.classList.toggle('has-timer', !!display);
    button.classList.toggle('timer-paused', display?.status === 'paused');
    button.classList.toggle('timer-complete', display?.status === 'finished' || display?.stopPointReached === true);
    button.dataset.timer = display?.kind || '';
    button.dataset.ringForeground = display?.ringForeground || 'first';
    button.dataset.ringBackground = display?.ringBackground || 'track';
    const totalCount = todos.done + todos.count;
    const [doneText, totalText] = [todos.done, totalCount].map(count => count > 99 ? '99+' : String(count));
    if (done.textContent !== doneText) done.textContent = doneText;
    if (total.textContent !== totalText) total.textContent = totalText;
    counts.hidden = !!display || totalCount === 0;
    value.hidden = !display && totalCount > 0;
    const timeText = display?.label ?? (totalCount === 0 ? '#' : '');
    const captionText = display ? display.taskName?.trim() || t(display.kind) : '';
    if (value.textContent !== timeText) value.textContent = timeText;
    if (caption.textContent !== captionText) caption.textContent = captionText;
    button.style.setProperty('--timer-progress', String((display?.progress ?? 0) * 100));
    alert.hidden = !timer.finished || display?.status === 'finished';
    const countLabel = t('todoCount', { done: todos.done, total: totalCount }) + (todos.due ? t('overdue') : '');
    const finishLabel = timer.finished && display?.status !== 'finished' ? t('countdownEnded') : '';
    const timerDescription = display ? `${display.taskName ? display.taskName + t('separator') : ''}${display.description}${t('separator')}` : '';
    const description = t('expand', { detail: timerDescription + countLabel + finishLabel });
    if (description !== previousDescription) {
      button.setAttribute('aria-label', description);
      previousDescription = description;
    }
    const timerHint = display ? `${captionText}${display.status === 'paused' ? t('pausedSuffix') : display.status === 'finished' ? t('finishedSuffix') : ''}${display.stopPointReached ? ` · ${t('stopPointReached')}` : ''}${t('separator')}` : '';
    const tooltip = t('expand', { detail: timerHint + countLabel + finishLabel }) + t('bubbleHelp');
    if (tooltip !== previousTooltip) {
      button.title = tooltip;
      previousTooltip = tooltip;
    }
    host.classList.toggle('due', todos.due);
  }
  render();
  return {
    updateTimer(state) { timer = state; render(); },
    updateCount(state) { todos = state; render(); },
  };
}
