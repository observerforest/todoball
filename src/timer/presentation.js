import { t } from '../i18n/index.js';
import { clockValue, formatClock, hasUnseenCountdown } from './model.js';

const STOPWATCH_RING_MS = 30 * 60_000;

/**
 * Choose the clock shown on the collapsed ball, independently of the open timer tab.
 * Running clocks take precedence over paused clocks; countdown wins within each group.
 * @param {object} state Both clock states.
 * @param {number} now Current Unix milliseconds.
 * @returns {{kind: string, status: string, label: string, caption: string, description: string, progress: number}|null} Time text and clockwise progress, or null when idle.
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
  const caption = t(clock.status === 'finished' ? 'bubbleFinished' : clock.status === 'paused' ? 'bubblePaused' : kind === 'countdown' ? 'bubbleCountdown' : 'bubbleStopwatch');
  return {
    kind,
    status: clock.status,
    label: fullTime.startsWith('00:') ? fullTime.slice(3) : fullTime,
    caption,
    description: `${name} ${fullTime}${clock.status === 'paused' ? t('pausedSuffix') : clock.status === 'finished' ? t('finishedSuffix') : ''}`,
    progress: kind === 'countdown'
      ? Math.max(0, Math.min(1, 1 - value / clock.durationMs))
      : (value % STOPWATCH_RING_MS) / STOPWATCH_RING_MS,
  };
}
