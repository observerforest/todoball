/**
 * Decide whether an item can be linked to a timer.
 * @param {object} item Todo record.
 * @returns {boolean} True only for an undeleted item in the todo state.
 */
export function isLinkableTask(item) {
  return !item.deleted && item.status === 'todo';
}

/**
 * Unlink tasks that are no longer available without changing either clock.
 * A placeholder list during startup must not unlink restored task references.
 * @param {object} state Both timer states.
 * @param {object[]} items Current task records, including deleted/status-changed records.
 * @param {boolean} ready Whether the authoritative list has loaded; false preserves all links.
 * @returns {object} Original state if valid; otherwise a copy changing only task references.
 */
export function reconcileTaskLinks(state, items, ready = true) {
  if (!ready) return state;
  const allowed = new Set(items.filter(isLinkableTask).map(item => item.id));
  let next = state;
  for (const kind of ['stopwatch', 'countdown']) {
    if (state[kind].task && !allowed.has(state[kind].task.id)) {
      next = { ...next, [kind]: { ...next[kind], task: null } };
    }
  }
  return next;
}
