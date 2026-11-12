import { getLanguage, t } from '../i18n/index.js';
import { timerPresentation } from './presentation.js';
import { initialTimers, restoreTimers, changeClock, advanceTimers, countdownReminder, acknowledgeCountdown, hasUnseenCountdown, clockValue } from './model.js';
import { STOP_POINT_MIN, STOP_POINT_MAX, stopPointDuration, createStopPoint, extendStopPoint, stopPointReminder, acceptStopPoint } from './stop-point.js';
import { createTimerView } from './view.js';
import { isLinkableTask, reconcileTaskLinks } from './task-link.js';
import { persistTimerState } from './persistence.js';

const KEY = 'todoball.timers.v1';
const KINDS = ['stopwatch', 'countdown'];
const MIN_EDIT_DURATION = 60_000;
const EDIT_DURATION_STEP = 5 * 60_000;
const MAX_EDIT_DURATION = 180 * 60_000;

/**
 * Connect independent clocks to local persistence, optional todos and the desktop scheduler.
 * @param {{root: HTMLElement, onChange: () => void, onIndicator: (state: {running: boolean, finished: boolean, display: object|null}) => void, isVisible: () => boolean, onCollapse?: () => void, getStopPointDefaults?:()=>object}} options View host, actual page visibility, next-run stop defaults and integration callbacks. Finished indicators represent unseen countdown results; collapse is delegated to the shell.
 * @returns {object} Task choices, reminder delivery, isolated snapshots and controls for either independent clock.
 */
export function createTimers({ root, onChange, onIndicator, isVisible, onCollapse = () => {}, getStopPointDefaults = () => ({}) }) {
  let state = initialTimers();
  try { state = restoreTimers(JSON.parse(localStorage.getItem(KEY))); } catch {}
  state = advanceTimers(state, Date.now());
  let tasks = [];
  let stopOverride; // undefined derives from defaults/schedule; null explicitly skips this run.
  function stopDuration(now, forceEnabled = false) {
    if (!forceEnabled && stopOverride !== undefined) return stopOverride;
    const defaults = getStopPointDefaults();
    return stopPointDuration(forceEnabled ? { ...defaults, stopPointEnabled: true } : defaults,
      tasks.find(item => item.id === state.stopwatch.task?.id), now);
  }
  function prepareStop(now) {
    state = { ...state, stopwatch: { ...state.stopwatch, stopPoint: createStopPoint(stopDuration(now), `stop-point:${crypto.randomUUID()}`) } };
  }
  const view = createTimerView(root);
  let error = '';
  function render() {
    if (state.mode === 'countdown' && isVisible()) {
      const next = acknowledgeCountdown(state);
      if (next !== state) { state = next; save(); }
    }
    const now = Date.now();
    view.render(state, now, stopDuration(now));
    view.error.textContent = error ? t(error) : '';
    onIndicator({ running: state.stopwatch.status === 'running' || state.countdown.status === 'running', finished: hasUnseenCountdown(state), display: timerPresentation(state, now) });
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch { error = 'saveError'; }
  }
  function changed() { save(); render(); onChange(); }
  function showMode(mode) {
    if (!KINDS.includes(mode)) return;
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
  function setDuration(requested) {
    const clock = state.countdown;
    if (state.mode !== 'countdown' || ['running', 'paused'].includes(clock.status) || !Number.isFinite(requested)) return;
    // Bounds apply only to explicit edits. Restored durations remain untouched,
    // including second-level values from the previous duration editor.
    const durationMs = Math.max(MIN_EDIT_DURATION, Math.min(MAX_EDIT_DURATION, requested));
    state = { ...state, countdown: { ...state.countdown, durationMs, remainingMs: durationMs, status: 'idle', deadline: null, runId: null, notified: false, acknowledged: false } };
    error = '';
    changed();
  }
  view.less.addEventListener('click', () => setDuration(state.countdown.durationMs - EDIT_DURATION_STEP));
  view.more.addEventListener('click', () => setDuration(state.countdown.durationMs + EDIT_DURATION_STEP));
  view.presets.forEach(button => button.addEventListener('click', () => setDuration(Number(button.dataset.durationMinutes) * 60_000)));
  function adjustStop(delta) {
    if (state.mode !== 'stopwatch' || state.stopwatch.status !== 'idle') return;
    const duration = stopDuration(Date.now());
    if (duration === null) return;
    stopOverride = Math.max(STOP_POINT_MIN, Math.min(STOP_POINT_MAX, duration + delta));
    render();
  }
  view.stopPoint.less.addEventListener('click', () => adjustStop(-STOP_POINT_MIN));
  view.stopPoint.more.addEventListener('click', () => adjustStop(STOP_POINT_MIN));
  view.stopPoint.skip.addEventListener('click', () => {
    if (state.mode !== 'stopwatch' || state.stopwatch.status !== 'idle') return;
    stopOverride = stopDuration(Date.now()) === null ? stopDuration(Date.now(), true) : null;
    render();
  });
  view.stopPoint.end.addEventListener('click', () => reset('stopwatch'));
  /**
   * Extend the reached stopwatch stop by 15 minutes without opening or resetting either clock.
   * @returns {void} Persists the new threshold; calls before reaching a stop are ignored.
   */
  function extendStop() {
    const clock = extendStopPoint(state.stopwatch, clockValue(state, 'stopwatch', Date.now()), `stop-point:${crypto.randomUUID()}`);
    if (clock === state.stopwatch) return;
    state = { ...state, stopwatch: clock };
    changed();
  }
  view.stopPoint.extend.addEventListener('click', extendStop);
  /**
   * Toggle one clock while preserving the other clock and any saved duration.
   * @param {'stopwatch'|'countdown'} kind Target clock; defaults to the selected mode.
   * @returns {void} Persists and publishes the updated clock.
   */
  function toggle(kind = state.mode) {
    if (!KINDS.includes(kind)) return;
    const status = state[kind].status;
    error = '';
    const now = Date.now();
    if (kind === 'stopwatch' && status === 'idle') prepareStop(now);
    state = changeClock(state, kind, status === 'running' ? 'pause' : 'start', now, `countdown:${crypto.randomUUID()}`);
    changed();
  }
  /**
   * End one clock without clearing its associated task or changing the other clock.
   * @param {'stopwatch'|'countdown'} kind Target clock; defaults to the selected mode.
   * @returns {void} Persists and publishes the idle clock.
   */
  function reset(kind = state.mode) {
    if (!KINDS.includes(kind)) return;
    state = changeClock(state, kind, 'reset', Date.now());
    if (kind === 'stopwatch') stopOverride = undefined;
    error = '';
    changed();
  }
  view.toggle.addEventListener('click', () => toggle());
  view.reset.addEventListener('click', () => reset());
  view.collapse.addEventListener('click', onCollapse);
  view.finished.addEventListener('click', () => showMode('countdown'));
  function tick() {
    if (state.stopwatch.status !== 'running' && state.countdown.status !== 'running') {
      if (hasUnseenCountdown(state) && state.mode === 'countdown' && isVisible()) render();
      else if (state.mode === 'stopwatch' && state.stopwatch.status === 'idle' && isVisible()) render();
      return;
    }
    const next = advanceTimers(state, Date.now());
    if (next !== state) { state = next; changed(); }
    else render();
  }
  setInterval(tick, 250);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('focus', tick);
  view.tasks(tasks, state[state.mode].task);
  render();
  function show() {
    tick();
    // Opening the timer page shows the result that caused its attention cue,
    // even when the user had last selected the independent stopwatch.
    if (hasUnseenCountdown(state)) showMode('countdown');
    else render();
  }
  return {
    show,
    /** @returns {void} Acknowledges the current snapshot or throws; updates must not proceed after a failed write. */
    persistForUpdate() { persistTimerState(localStorage, KEY, state); },
    /** @returns {object} Detached timer state, safe for callers to inspect without mutating active clocks. */
    snapshot() { return structuredClone(state); },
    toggle,
    reset,
    extendStop,
    /**
     * Select either clock without pausing or resetting it.
     * @param {'stopwatch'|'countdown'} kind Mode to display after the host opens the page.
     * @returns {void} Updates the selected mode; only an actually visible result is acknowledged.
     */
    openMode(kind) { showMode(kind); },
    /**
     * Start a todo on an idle stopwatch, preserving any occupied stopwatch.
     * @param {string} id Identifier of an undeleted todo in the loaded task list.
     * @returns {{result: 'started'|'existing'|'busy'|'unavailable', kind: 'stopwatch', status: string, taskId: string|null}} Outcome and current stopwatch identity. Existing and busy clocks are opened without resuming or replacing them.
     */
    startTask(id) {
      const item = tasks.find(item => item.id === id && isLinkableTask(item));
      let result = 'unavailable';
      if (item) {
        const clock = state.stopwatch;
        if (clock.status === 'running' || clock.status === 'paused') {
          result = clock.task?.id === id ? 'existing' : 'busy';
        } else {
          state = { ...state, stopwatch: { ...clock, task: { id: item.id, text: item.text } } };
          const now = Date.now();
          prepareStop(now);
          state = changeClock(state, 'stopwatch', 'start', now);
          result = 'started';
        }
        showMode('stopwatch');
      }
      return { result, kind: 'stopwatch', status: state.stopwatch.status, taskId: state.stopwatch.task?.id || null };
    },
    focus() { show(); view.toggle.focus(); },
    updateTasks(items, ready = true) {
      tasks = items;
      const next = reconcileTaskLinks(state, tasks, ready);
      const unlinked = next !== state;
      state = next;
      view.tasks(tasks, state[state.mode].task);
      if (unlinked) changed();
      else if (state.stopwatch.status === 'idle') render();
    },
    refreshLanguage() { view.tasks(tasks, state[state.mode].task); render(); },
    /** @returns {void} Refresh the next-run preview without changing either active clock. */
    refreshDefaults() { render(); },
    /** @returns {object|null} The stopwatch's independent pending notification. */
    stopReminder() { return stopPointReminder(state.stopwatch, getLanguage()); },
    /**
     * Accept this stop's receipt even if it arrived while paused; older stops are ignored.
     * @param {string} id Native receipt identity.
     * @returns {void} Persists accepted delivery once without stopping either clock.
     */
    handleStopReminder(id) {
      const clock = acceptStopPoint(state.stopwatch, id);
      if (clock !== state.stopwatch) { state = { ...state, stopwatch: clock }; changed(); }
    },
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
