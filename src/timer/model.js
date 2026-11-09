import { restoreStopPoint } from './stop-point.js';

export const DEFAULT_DURATION = 25 * 60_000;
export const MAX_DURATION = (99 * 3600 + 59 * 60 + 59) * 1000;
const KINDS = ['stopwatch', 'countdown'];
const idleClock = () => ({ status: 'idle', elapsedMs: 0, startedAt: null, task: null, stopPoint: null });

/**
 * Create two independent clocks, initially showing the stopwatch.
 * @returns {object} Serializable timer state; timestamps use Unix milliseconds.
 */
export function initialTimers() {
  return { mode: 'stopwatch', stopwatch: idleClock(), countdown: {
    status: 'idle', durationMs: DEFAULT_DURATION, remainingMs: DEFAULT_DURATION,
    deadline: null, runId: null, notified: false, acknowledged: false, task: null,
  } };
}
const finite = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const taskValue = (task) => task && typeof task.id === 'string' && typeof task.text === 'string'
  ? { id: task.id, text: task.text } : null;

/**
 * Restore persisted clocks while rejecting malformed or impossible running states.
 * @param {unknown} raw Decoded local preferences.
 * @returns {object} Valid independent clocks, safe to advance with the current time.
 */
export function restoreTimers(raw) {
  const state = initialTimers();
  if (!raw || typeof raw !== 'object') return state;
  if (KINDS.includes(raw.mode)) state.mode = raw.mode;
  const watch = raw.stopwatch;
  if (watch && finite(watch.elapsedMs)) {
    state.stopwatch = { ...idleClock(), elapsedMs: watch.elapsedMs, task: taskValue(watch.task) };
    if (watch.status === 'running' && finite(watch.startedAt)) Object.assign(state.stopwatch, { status: 'running', startedAt: watch.startedAt });
    else if (watch.status === 'paused') state.stopwatch.status = 'paused';
    if (state.stopwatch.status !== 'idle') state.stopwatch.stopPoint = restoreStopPoint(watch.stopPoint);
  }
  const count = raw.countdown;
  if (count && finite(count.durationMs) && count.durationMs >= 1000 && count.durationMs <= MAX_DURATION) {
    const clock = state.countdown;
    Object.assign(clock, { durationMs: count.durationMs, remainingMs: count.durationMs, task: taskValue(count.task) });
    const validRun = typeof count.runId === 'string' && count.runId.startsWith('countdown:') && finite(count.deadline);
    if (count.status === 'running' && validRun) Object.assign(clock, { status: 'running', deadline: count.deadline, runId: count.runId });
    else if (count.status === 'paused' && finite(count.remainingMs) && count.remainingMs > 0 && count.remainingMs <= count.durationMs) Object.assign(clock, { status: 'paused', remainingMs: count.remainingMs });
    else if (count.status === 'finished' && validRun) Object.assign(clock, { status: 'finished', remainingMs: 0, deadline: count.deadline, runId: count.runId, notified: !!count.notified, acknowledged: count.acknowledged === true });
  }
  return state;
}

/**
 * Read a clock from timestamps, so throttled rendering never slows the clock.
 * @param {object} state Timer state.
 * @param {'stopwatch'|'countdown'} kind Clock to read.
 * @param {number} now Current Unix milliseconds.
 * @returns {number} Elapsed or remaining milliseconds, clamped to zero.
 */
export function clockValue(state, kind, now) {
  const clock = state[kind];
  if (kind === 'stopwatch') return clock.elapsedMs + (clock.status === 'running' ? Math.max(0, now - clock.startedAt) : 0);
  return clock.status === 'running' ? Math.max(0, clock.deadline - now) : clock.remainingMs;
}

/**
 * Apply a clock action without changing its associated todo or the other clock.
 * @param {object} state Current serializable state.
 * @param {'stopwatch'|'countdown'} kind Target clock.
 * @param {'start'|'pause'|'reset'} action User operation.
 * @param {number} now Current Unix milliseconds.
 * @param {string} runId Unique countdown delivery ID for this start/resume.
 * @returns {object} Next state; starting an already running clock is a no-op.
 */
export function changeClock(state, kind, action, now, runId = '') {
  const next = advanceTimers(state, now);
  const clock = { ...next[kind] };
  if (action === 'reset') {
    if (kind === 'stopwatch') Object.assign(clock, idleClock(), { task: clock.task });
    else Object.assign(clock, { status: 'idle', remainingMs: clock.durationMs, deadline: null, runId: null, notified: false, acknowledged: false });
  } else if (action === 'start' && clock.status !== 'running') {
    if (kind === 'stopwatch') Object.assign(clock, { status: 'running', startedAt: now });
    else {
      const remaining = clock.status === 'paused' ? clock.remainingMs : clock.durationMs;
      Object.assign(clock, { status: 'running', remainingMs: remaining, deadline: now + remaining, runId, notified: false, acknowledged: false });
    }
  } else if (action === 'pause' && clock.status === 'running') {
    if (kind === 'stopwatch') Object.assign(clock, { status: 'paused', elapsedMs: clockValue(next, kind, now), startedAt: null });
    else Object.assign(clock, { status: 'paused', remainingMs: clockValue(next, kind, now), deadline: null, runId: null });
  }
  return { ...next, [kind]: clock };
}

/**
 * Finish an expired countdown, preserving its pending desktop notification ID.
 * @param {object} state Timer state.
 * @param {number} now Current Unix milliseconds.
 * @returns {object} Original state unless a running countdown has reached zero.
 */
export function advanceTimers(state, now) {
  if (state.countdown.status !== 'running' || state.countdown.deadline > now) return state;
  return { ...state, countdown: { ...state.countdown, status: 'finished', remainingMs: 0 } };
}

/**
 * Keep the unread completion cue separate from the countdown's finished result.
 * @param {object} state Current timer state, including states from older versions.
 * @returns {boolean} Whether the finished countdown still needs to be viewed.
 */
export function hasUnseenCountdown(state) {
  return state.countdown.status === 'finished' && state.countdown.acknowledged !== true;
}

/**
 * Acknowledge a viewed result without resetting either clock or claiming OS delivery.
 * @param {object} state Current timer state.
 * @returns {object} State with the completion cue dismissed; unrelated state is preserved.
 */
export function acknowledgeCountdown(state) {
  return hasUnseenCountdown(state)
    ? { ...state, countdown: { ...state.countdown, acknowledged: true } }
    : state;
}

/**
 * Format a time display without wrapping after 24 hours.
 * @param {number} milliseconds Elapsed or remaining time.
 * @param {boolean} countdown Round remaining seconds upward to avoid early zero.
 * @returns {string} HH:MM:SS, with hours expanding beyond two digits if needed.
 */
export function formatClock(milliseconds, countdown = false) {
  const seconds = Math.max(0, (countdown ? Math.ceil : Math.floor)(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

/**
 * Return the current countdown notification, including one finished while hidden.
 * @param {object} state Timer state.
 * @param {string} language Interface language for the notification; defaults to Chinese.
 * @returns {{id: string, text: string, at: number}|null} Reminder for the existing desktop scheduler.
 */
export function countdownReminder(state, language = 'zh') {
  const clock = state.countdown;
  if (!['running', 'finished'].includes(clock.status) || clock.notified || !clock.runId) return null;
  return { id: clock.runId, text: language === 'en'
    ? (clock.task ? `Countdown finished: ${clock.task.text}` : 'Countdown finished. Time is up!')
    : (clock.task ? `倒计时结束：${clock.task.text}` : '倒计时结束，时间到！'), at: clock.deadline };
}
