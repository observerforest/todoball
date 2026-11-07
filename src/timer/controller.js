import { getLanguage, t } from '../i18n/index.js';
import { timerPresentation } from './presentation.js';
import { initialTimers, restoreTimers, changeClock, advanceTimers, countdownReminder, MAX_DURATION } from './model.js';
import { createTimerView } from './view.js';
import { isLinkableTask, reconcileTaskLinks } from './task-link.js';

const KEY = 'floattodo.timers.v1';

/**
 * Connect independent clocks to local persistence, optional todos and the desktop scheduler.
 * @param {{root: HTMLElement, onChange: () => void, onIndicator: (state: {running: boolean, finished: boolean, display: object|null}) => void}} options View host and integration callbacks.
 * @returns {object} Controls to refresh task choices, focus the page and deliver reminders.
 */
export function createTimers({ root, onChange, onIndicator }) {
  let state = initialTimers();
  try { state = restoreTimers(JSON.parse(localStorage.getItem(KEY))); } catch {}
  state = advanceTimers(state, Date.now());
  let tasks = [];
  const view = createTimerView(root);
  let error = '';
  function render() {
    const now = Date.now();
    view.render(state, now);
    view.error.textContent = error ? t(error) : '';
    onIndicator({ running: state.stopwatch.status === 'running' || state.countdown.status === 'running', finished: state.countdown.status === 'finished', display: timerPresentation(state, now) });
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch { error = 'saveError'; }
  }
  function changed() { save(); render(); onChange(); }
  function showMode(mode) {
    state = { ...state, mode };
    error = '';
    view.tasks(tasks, state[mode].task);
    changed();
  }
  view.modes.forEach(button => button.addEventListener('click', () => showMode(button.dataset.mode)));
  view.task.addEventListener('change', () => {
    const clock = state[state.mode];
    if (clock.status === 'running' || clock.status === 'paused') return;
    const item = tasks.find(item => item.id === view.task.value && isLinkableTask(item));
    state = { ...state, [state.mode]: { ...clock, task: item ? { id: item.id, text: item.text } : null } };
    changed();
  });
  function readDuration() {
    const inputs = [view.hours, view.minutes, view.seconds];
    const values = inputs.map(input => Number(input.value));
    if (inputs.some(input => input.value.trim() === '' || !input.checkValidity()) || values.some(value => !Number.isInteger(value))) {
      error = 'durationError';
      return false;
    }
    const durationMs = (values[0] * 3600 + values[1] * 60 + values[2]) * 1000;
    if (durationMs < 1000 || durationMs > MAX_DURATION) { error = 'minimumDuration'; return false; }
    state = { ...state, countdown: { ...state.countdown, durationMs, remainingMs: durationMs, status: 'idle', deadline: null, runId: null, notified: false } };
    error = '';
    return true;
  }
  view.toggle.addEventListener('click', () => {
    const kind = state.mode;
    const status = state[kind].status;
    if (kind === 'countdown' && (status === 'idle' || status === 'finished') && !readDuration()) { render(); return; }
    error = '';
    state = changeClock(state, kind, status === 'running' ? 'pause' : 'start', Date.now(), `countdown:${crypto.randomUUID()}`);
    changed();
  });
  view.reset.addEventListener('click', () => {
    state = changeClock(state, state.mode, 'reset', Date.now());
    error = '';
    changed();
  });
  view.finished.addEventListener('click', () => showMode('countdown'));
  function tick() {
    if (state.stopwatch.status !== 'running' && state.countdown.status !== 'running') return;
    const next = advanceTimers(state, Date.now());
    if (next !== state) { state = next; changed(); }
    else render();
  }
  setInterval(tick, 250);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('focus', tick);
  view.tasks(tasks, state[state.mode].task);
  render();
  return {
    focus() { tick(); view.toggle.focus(); },
    updateTasks(items, ready = true) {
      tasks = items;
      const next = reconcileTaskLinks(state, tasks, ready);
      const unlinked = next !== state;
      state = next;
      view.tasks(tasks, state[state.mode].task);
      if (unlinked) changed();
    },
    refreshLanguage() { view.tasks(tasks, state[state.mode].task); render(); },
    reminder() { return countdownReminder(state, getLanguage()); },
    handleReminder(id) {
      if (!id.startsWith('countdown:')) return false;
      if (id === state.countdown.runId) {
        state = advanceTimers(state, Date.now());
        state = { ...state, countdown: { ...state.countdown, notified: true } };
        changed();
      }
      return true;
    },
  };
}
