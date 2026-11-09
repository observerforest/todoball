import { clockValue } from './model.js';

const STOPWATCH_RING_MS = 30 * 60_000;

/**
 * Read the selected clock's ring without changing its state or stored duration.
 * @param {object} state Independent timer states.
 * @param {'stopwatch'|'countdown'} kind Clock represented by this ring.
 * @param {number} now Current Unix milliseconds.
 * @returns {number} Filled fraction from zero to one; finished countdowns show a full ring.
 */
export function focusRingProgress(state, kind, now) {
  const clock = state[kind];
  const value = clockValue(state, kind, now);
  if (kind === 'stopwatch') return (value % STOPWATCH_RING_MS) / STOPWATCH_RING_MS;
  if (clock.status === 'finished') return 1;
  return Math.max(0, Math.min(1, value / clock.durationMs));
}
