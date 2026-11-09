import { clockValue, formatClock } from '../timer/model.js';

/**
 * Read the active clock associated with one timeline task.
 * @param {object|null} state Both independent clocks.
 * @param {string} id Task ID.
 * @param {number} now Current timestamp.
 * @returns {{kind:string,status:string,label:string}|null} Running clocks precede paused clocks, with countdown winning ties.
 */
export function taskTimer(state, id, now = Date.now()) {
  if (!state) return null;
  for (const status of ['running', 'paused']) {
    for (const kind of ['countdown', 'stopwatch']) {
      if (state[kind].status !== status || state[kind].task?.id !== id) continue;
      const full = formatClock(clockValue(state, kind, now), kind === 'countdown');
      return { kind, status, label: full.startsWith('00:') ? full.slice(3) : full };
    }
  }
  return null;
}
