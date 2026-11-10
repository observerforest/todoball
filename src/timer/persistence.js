/**
 * Persist and read back the current timer snapshot before handing off to an installer.
 * @param {Storage} storage Existing timer storage, injectable for isolated tests.
 * @param {string} key Existing timer key; this operation introduces no format change.
 * @param {object} state Current timer snapshot, including running/paused anchors and delivery flags.
 * @returns {void} Throws if the storage write fails or cannot be read back unchanged.
 */
export function persistTimerState(storage, key, state) {
  const value = JSON.stringify(state);
  storage.setItem(key, value);
  if (storage.getItem(key) !== value) throw Error('timer_save_failed');
}
