export const STOP_POINT_MIN = 5 * 60_000;
export const STOP_POINT_MAX = 240 * 60_000;
const EXTENSION = 15 * 60_000;
const active = clock => clock.status === 'running' || clock.status === 'paused';

/**
 * Read local stop defaults without mutating settings or active timers.
 * @param {object|null} settings Stored settings; absent/invalid values use enabled/40 minutes.
 * @returns {{stopPointEnabled:boolean,stopPointMinutes:number}} Valid initial-run preferences.
 */
export function stopPointDefaults(settings) {
  const minutes = settings?.stopPointMinutes;
  return {
    stopPointEnabled: typeof settings?.stopPointEnabled === 'boolean' ? settings.stopPointEnabled : true,
    stopPointMinutes: Number.isInteger(minutes) && minutes >= 5 && minutes <= 240 ? minutes : 40,
  };
}

/**
 * Resolve an initial stop using a future schedule end, or the saved default.
 * @param {object} settings Local preferences; disabled always wins over a schedule.
 * @param {object|null} task Optional linked item with a schedule in Unix milliseconds.
 * @param {number} now Start/preview time in Unix milliseconds.
 * @returns {number|null} Duration in milliseconds, bounded to 5–240 minutes, or no stop.
 */
export function stopPointDuration(settings, task, now) {
  const defaults = stopPointDefaults(settings);
  if (!defaults.stopPointEnabled) return null;
  const schedule = task?.schedule;
  const scheduled = Number.isFinite(schedule?.start) && Number.isFinite(schedule?.end) && schedule.end > schedule.start && schedule.end > now;
  const duration = scheduled ? schedule.end - now : defaults.stopPointMinutes * 60_000;
  return Math.max(STOP_POINT_MIN, Math.min(STOP_POINT_MAX, duration));
}

/**
 * Initialize one independently identified stop; null means explicitly skipped.
 * @param {number|null} elapsedMs Threshold of accumulated running time, not a wall-clock deadline.
 * @param {string} notificationId Unique stop-point: ID, replaced when extending or starting anew.
 * @returns {object|null} Serializable stop with unconfirmed notification delivery.
 */
export function createStopPoint(elapsedMs, notificationId) {
  return restoreStopPoint({ elapsedMs, notificationId, notified: false });
}

/**
 * Restore a stop while allowing extensions beyond the initial 240-minute limit.
 * @param {unknown} raw Stored stop, including absent fields from older versions.
 * @returns {{elapsedMs:number,notificationId:string,notified:boolean}|null} Valid stop or none.
 */
export function restoreStopPoint(raw) {
  if (!raw || !Number.isSafeInteger(raw.elapsedMs) || raw.elapsedMs < STOP_POINT_MIN ||
      typeof raw.notificationId !== 'string' || !/^stop-point:.+/.test(raw.notificationId)) return null;
  return { elapsedMs: raw.elapsedMs, notificationId: raw.notificationId, notified: raw.notified === true };
}

/**
 * Derive the attention cue independently of notification permission or delivery.
 * @param {object} clock Stopwatch state; idle clocks cannot have a reached stop.
 * @param {number} elapsedMs Current accumulated running time, excluding pauses.
 * @returns {boolean} Whether the current stop has been reached and awaits a decision.
 */
export function reachedStopPoint(clock, elapsedMs) {
  return active(clock) && !!clock.stopPoint && elapsedMs >= clock.stopPoint.elapsedMs;
}

/**
 * Extend a reached stop without resetting elapsed time or resuming a paused clock.
 * @param {object} clock Stopwatch state.
 * @param {number} elapsedMs Current elapsed running time.
 * @param {string} notificationId Fresh ID so old receipts cannot acknowledge the new stop.
 * @returns {object} Stopwatch with a new stop; if old+15 is already past, grants 15 from now.
 */
export function extendStopPoint(clock, elapsedMs, notificationId) {
  if (!reachedStopPoint(clock, elapsedMs)) return clock;
  const next = clock.stopPoint.elapsedMs + EXTENSION;
  const threshold = next > elapsedMs ? next : elapsedMs + EXTENSION;
  const stopPoint = createStopPoint(threshold, notificationId);
  return stopPoint ? { ...clock, stopPoint } : clock;
}

/**
 * Schedule a running stopwatch against its remaining elapsed duration.
 * @param {object} clock Stopwatch state; paused, skipped and accepted stops have no alarm.
 * @param {'zh'|'en'} language Notification language.
 * @returns {{id:string,text:string,at:number}|null} Stable native scheduler entry, even after due.
 */
export function stopPointReminder(clock, language = 'zh') {
  const stop = clock.stopPoint;
  if (clock.status !== 'running' || !stop || stop.notified) return null;
  const minutes = Math.floor(stop.elapsedMs / 60_000);
  return {
    id: stop.notificationId,
    at: clock.startedAt + stop.elapsedMs - clock.elapsedMs,
    text: language === 'en' ? `${minutes} minutes in. Keep going?` : `已经 ${minutes} 分钟了，要不要停下来？`,
  };
}

/**
 * Record accepted delivery for this stop, including a receipt arriving during pause.
 * @param {object} clock Current stopwatch.
 * @param {string} notificationId Accepted stop identity; older stops are ignored.
 * @returns {object} Updated stopwatch, or the same object for irrelevant/repeated receipts.
 */
export function acceptStopPoint(clock, notificationId) {
  return active(clock) && clock.stopPoint?.notificationId === notificationId && !clock.stopPoint.notified
    ? { ...clock, stopPoint: { ...clock.stopPoint, notified: true } } : clock;
}
