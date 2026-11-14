import { t } from '../i18n/index.js';
import { clockValue, formatClock, hasUnseenCountdown } from './model.js';
import { focusRingLayers, focusRingProgress } from './focus-ring.js';
import { reachedStopPoint } from './stop-point.js';

/**
 * Choose the clock shown on the collapsed ball, independently of the open timer tab.
 * Running clocks take precedence over paused clocks; countdown wins within each group.
 * @param {object} state Both clock states.
 * @param {number} now Current Unix milliseconds.
 * @returns {{kind: string, status: string, stopPointReached: boolean, label: string, caption: string, taskName: string, description: string, progress: number, ringForeground: string, ringBackground: string}|null} Time text, stop attention cue, optional task name and current/previous ring layers, or null when idle.
 */
export function timerPresentation(state, now) {
  let kind;
  for (const status of ['running', 'paused']) {
    kind = ['countdown', 'stopwatch'].find(name => state[name].status === status);
    if (kind) break;
  }
  if (!kind && hasUnseenCountdown(state)) kind = 'countdown';
  if (!kind) return null;
  const clock = state[kind];
  const value = clockValue(state, kind, now);
  const fullTime = formatClock(value, kind === 'countdown');
  const name = t(kind);
  const stopPointReached = kind === 'stopwatch' && reachedStopPoint(clock, value);
  const caption = t(clock.status === 'finished' ? 'bubbleFinished' : clock.status === 'paused' ? 'bubblePaused' : kind === 'countdown' ? 'bubbleCountdown' : 'bubbleStopwatch');
  return {
    kind,
    status: clock.status,
    stopPointReached,
    label: fullTime.startsWith('00:') ? fullTime.slice(3) : fullTime,
    caption,
    taskName: clock.task?.text || '',
    description: `${name} ${fullTime}${clock.status === 'paused' ? t('pausedSuffix') : clock.status === 'finished' ? t('finishedSuffix') : ''}${stopPointReached ? ` · ${t('stopPointReached')}` : ''}`,
    progress: focusRingProgress(state, kind, now),
    ...focusRingLayers(state, kind, now),
  };
}
