import { t, translatePage } from '../i18n/index.js';
import { clockValue, formatClock, hasUnseenCountdown } from './model.js';
import { createTaskSelect } from './task-select.js';
import { isLinkableTask } from './task-link.js';

/**
 * Build the timer component once; ticking updates text without replacing inputs.
 * @param {HTMLElement} root Timer page container.
 * @returns {object} Named controls and render/task-list methods for the controller.
 */
export function createTimerView(root) {
  root.innerHTML = `
    <div class="timer-modes" role="group" data-i18n-label="timerModes">
      <button type="button" data-mode="stopwatch" aria-pressed="true" data-i18n="stopwatch">正计时</button>
      <button type="button" data-mode="countdown" aria-pressed="false" data-i18n="countdown">倒计时</button>
    </div>
    <label class="timer-task-label" for="timer-task-trigger"><span data-i18n="task">关联待办</span> <span class="optional" data-i18n="optional">可选</span></label>
    <select id="timer-task" data-i18n-label="task"><option value="">独立计时</option></select>
    <div class="timer-dial">
      <p id="timer-status" class="timer-status" role="status">准备开始</p>
      <output id="timer-display" class="timer-display" data-i18n-label="elapsed" aria-live="off">00:00:00</output>
      <p id="timer-context" class="timer-context">留一段时间，专注眼前的事</p>
    </div>
    <fieldset id="timer-duration" class="timer-duration" hidden>
      <legend data-i18n="duration">倒计时时长</legend>
      <label><input id="timer-hours" data-i18n-label="hoursLabel" type="number" min="0" max="99" step="1" value="0"><span data-i18n="hours">时</span></label>
      <label><input id="timer-minutes" data-i18n-label="minutesLabel" type="number" min="0" max="59" step="1" value="25"><span data-i18n="minutes">分</span></label>
      <label><input id="timer-seconds" data-i18n-label="secondsLabel" type="number" min="0" max="59" step="1" value="0"><span data-i18n="seconds">秒</span></label>
    </fieldset>
    <p id="timer-error" class="timer-error" role="alert"></p>
    <div class="timer-actions">
      <button id="timer-toggle" type="button" class="timer-primary">开始</button>
      <button id="timer-reset" type="button" class="timer-secondary" data-i18n="reset">重置</button>
    </div>
    <button id="timer-finished" class="timer-finished" type="button" hidden data-i18n="finishedLink">倒计时已结束 · 点击查看</button>
    <p id="timer-note" class="timer-note">收起后继续计时</p>
  `;
  translatePage(root);
  const get = id => root.querySelector(`#${id}`);
  const controls = {
    modes: [...root.querySelectorAll('[data-mode]')],
    task: get('timer-task'), toggle: get('timer-toggle'), reset: get('timer-reset'),
    duration: get('timer-duration'), hours: get('timer-hours'), minutes: get('timer-minutes'), seconds: get('timer-seconds'),
    error: get('timer-error'), finished: get('timer-finished'),
  };
  const taskSelect = createTaskSelect(controls.task);
  let durationKey = '';
  const setText = (element, value) => { if (element.textContent !== value) element.textContent = value; };

  return {
    ...controls,
    render(state, now) {
      const kind = state.mode;
      const clock = state[kind];
      controls.modes.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === kind)));
      setText(get('timer-display'), formatClock(clockValue(state, kind, now), kind === 'countdown'));
      setText(get('timer-status'), t({ idle: 'ready', running: kind === 'stopwatch' ? 'timing' : 'countingDown', paused: 'paused', finished: 'finished' }[clock.status]));
      root.dataset.status = clock.status;
      get('timer-context').textContent = clock.task?.text || t('focus');
      controls.toggle.textContent = t({ idle: 'start', running: 'pause', paused: 'resume', finished: 'restart' }[clock.status]);
      controls.reset.disabled = clock.status === 'idle';
      const locked = clock.status === 'running' || clock.status === 'paused';
      taskSelect.setDisabled(locked);
      controls.duration.hidden = kind !== 'countdown';
      controls.duration.disabled = locked;
      const key = `${kind}:${state.countdown.durationMs}`;
      if (key !== durationKey) {
        const seconds = state.countdown.durationMs / 1000;
        controls.hours.value = Math.floor(seconds / 3600);
        controls.minutes.value = Math.floor(seconds / 60) % 60;
        controls.seconds.value = seconds % 60;
        durationKey = key;
      }
      controls.finished.hidden = !hasUnseenCountdown(state) || kind === 'countdown';
      setText(get('timer-note'), t({ idle: 'noteIdle', running: 'noteRunning', paused: 'notePaused', finished: 'noteFinished' }[clock.status]));
    },
    tasks(items, selected) {
      controls.task.replaceChildren(new Option(t('independent'), ''));
      for (const item of items.filter(isLinkableTask)) {
        controls.task.add(new Option(item.text, item.id));
      }
      controls.task.value = selected?.id || '';
      taskSelect.refresh();
    },
  };
}
