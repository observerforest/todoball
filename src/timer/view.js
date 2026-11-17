import { t, translatePage } from '../i18n/index.js';
import { clockValue, formatClock, hasUnseenCountdown } from './model.js';
import { createTaskSelect } from './task-select.js';
import { isLinkableTask } from './task-link.js';
import { focusRingLayers, focusRingProgress } from './focus-ring.js';
import { createStopPointView } from './stop-point-view.js';
import { reachedStopPoint } from './stop-point.js';

/**
 * Build a focus page once; clock ticks update text and ring attributes in place.
 * @param {HTMLElement} root Timer page container inside the focus overlay.
 * @returns {object} Named controls and render/task-list methods for the controller.
 */
export function createTimerView(root) {
  root.innerHTML = `
    <div class="timer-glow" aria-hidden="true"></div>
    <div class="timer-modes" role="group" data-i18n-label="timerModes">
      <button type="button" data-mode="stopwatch" aria-pressed="true"><span data-i18n="stopwatch">正计时</span><span class="timer-mode-dot" data-running-mode="stopwatch" aria-hidden="true" hidden></span></button>
      <button type="button" data-mode="countdown" aria-pressed="false"><span data-i18n="countdown">倒计时</span><span class="timer-mode-dot" data-running-mode="countdown" aria-hidden="true" hidden></span></button>
    </div>
    <div class="timer-dial">
      <svg class="timer-ring" viewBox="0 0 240 240" aria-hidden="true">
        <circle class="timer-ring-track" cx="120" cy="120" r="108"></circle>
        <circle id="timer-ring-progress" class="timer-ring-progress" cx="120" cy="120" r="108" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 120 120)"></circle>
      </svg>
      <div class="timer-dial-content">
        <output id="timer-display" class="timer-display" data-i18n-label="elapsed" aria-live="off">00:00</output>
        <p id="timer-status" class="timer-status" role="status">准备开始</p>
        <div id="stop-point-reached" class="stop-point-reached" hidden></div>
        <div id="timer-duration" class="timer-duration" role="group" data-i18n-label="duration" hidden>
          <button id="timer-less" type="button" data-i18n-label="focusLess">−</button>
          <span id="timer-duration-label"></span>
          <button id="timer-more" type="button" data-i18n-label="focusMore">+</button>
        </div>
      </div>
    </div>
    <div id="timer-presets" class="timer-presets" role="group" data-i18n-label="focusDurationPresets" hidden>
      <button type="button" data-duration-minutes="15">15 分钟</button>
      <button type="button" data-duration-minutes="25">25 分钟</button>
      <button type="button" data-duration-minutes="45">45 分钟</button>
      <button type="button" data-duration-minutes="60">60 分钟</button>
    </div>
    <div class="timer-task-link">
      <label class="timer-task-label" for="timer-task-trigger" data-i18n="task">关联一条</label>
      <select id="timer-task" data-i18n-label="task"><option value="">不关联</option></select>
    </div>
    <p id="timer-error" class="timer-error" role="alert"></p>
    <button id="timer-finished" class="timer-finished" type="button" hidden data-i18n="finishedLink">倒计时已结束 · 点击查看</button>
    <div id="timer-stop-point"></div>
    <div class="timer-actions">
      <button id="timer-reset" type="button" class="timer-secondary" data-i18n="focusEnd">结束</button>
      <button id="timer-toggle" type="button" class="timer-primary">开始</button>
      <button id="timer-collapse" type="button" class="timer-secondary" data-i18n="focusCollapse">收起</button>
    </div>
    <p id="timer-note" class="timer-note">收起后继续计时</p>
  `;
  const get = id => root.querySelector(`#${id}`);
  const overlay = root.closest('#timer-overlay');
  const controls = {
    modes: [...root.querySelectorAll('[data-mode]')],
    task: get('timer-task'), toggle: get('timer-toggle'), reset: get('timer-reset'),
    collapse: get('timer-collapse'), duration: get('timer-duration'),
    less: get('timer-less'), more: get('timer-more'),
    presets: [...root.querySelectorAll('[data-duration-minutes]')],
    error: get('timer-error'), finished: get('timer-finished'),
  };
  translatePage(root);
  const taskSelect = createTaskSelect(controls.task);
  const stopPoint = createStopPointView(get('timer-stop-point'), get('stop-point-reached'));
  const setText = (element, value) => { if (element.textContent !== value) element.textContent = value; };

  return {
    ...controls,
    stopPoint,
    render(state, now, stopPreview = null) {
      const kind = state.mode;
      const clock = state[kind];
      const locked = clock.status === 'running' || clock.status === 'paused';
      const editing = kind === 'countdown' && clock.status === 'idle';
      controls.modes.forEach(button => {
        const mode = button.dataset.mode;
        const running = state[mode].status === 'running';
        button.setAttribute('aria-pressed', String(mode === kind));
        button.setAttribute('aria-label', running ? t('focusModeRunning', { mode: t(mode) }) : t(mode));
        button.querySelector('[data-running-mode]').hidden = !running || mode === kind;
      });
      const fullTime = formatClock(clockValue(state, kind, now), kind === 'countdown');
      setText(get('timer-display'), fullTime.startsWith('00:') ? fullTime.slice(3) : fullTime);
      get('timer-display').dataset.long = String(fullTime.length > 8 || !fullTime.startsWith('00:'));
      setText(get('timer-status'), t({ idle: 'ready', running: kind === 'stopwatch' ? 'timing' : 'countingDown', paused: 'paused', finished: 'focusFinished' }[clock.status]));
      get('timer-status').hidden = editing;
      root.dataset.mode = kind;
      root.dataset.status = clock.status;
      const stopReached = kind === 'stopwatch' && reachedStopPoint(clock, clockValue(state, 'stopwatch', now));
      root.dataset.stopPointReached = String(stopReached);
      if (overlay) overlay.dataset.stopPointReached = String(stopReached);
      stopPoint.render(state.stopwatch, stopPreview, clockValue(state, 'stopwatch', now), kind === 'stopwatch');
      if (overlay) {
        overlay.dataset.mode = kind;
        overlay.dataset.status = clock.status;
        Object.assign(overlay.dataset, focusRingLayers(state, kind, now));
      }
      get('timer-ring-progress').setAttribute('stroke-dashoffset', String(100 * (1 - focusRingProgress(state, kind, now))));
      // WebKit can cancel a click when its pressed text node is replaced mid-tick.
      setText(controls.toggle, t({ idle: 'start', running: 'pause', paused: 'resume', finished: 'focusAgain' }[clock.status]));
      controls.reset.disabled = clock.status === 'idle';
      taskSelect.setDisabled(locked);
      controls.duration.hidden = !editing;
      get('timer-presets').hidden = !editing;
      controls.less.disabled = locked || state.countdown.durationMs <= 60_000;
      controls.more.disabled = locked || state.countdown.durationMs >= 180 * 60_000;
      setText(get('timer-duration-label'), t('focusMinutes', { minutes: Number((state.countdown.durationMs / 60_000).toFixed(2)) }));
      controls.presets.forEach(button => {
        const minutes = Number(button.dataset.durationMinutes);
        button.disabled = locked;
        button.textContent = t('focusMinutes', { minutes });
        button.setAttribute('aria-pressed', String(state.countdown.durationMs === minutes * 60_000));
      });
      controls.finished.hidden = !hasUnseenCountdown(state) || kind === 'countdown';
      setText(get('timer-note'), t({ idle: 'noteIdle', running: 'noteRunning', paused: 'notePaused', finished: 'noteFinished' }[clock.status]));
    },
    tasks(items, selected) {
      controls.task.replaceChildren(new Option(t('focusUnlinked'), ''));
      for (const item of items.filter(isLinkableTask)) controls.task.add(new Option(item.text, item.id));
      controls.task.value = selected?.id || '';
      taskSelect.refresh();
    },
  };
}
