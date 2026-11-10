/** @param {object} timers Detached timer snapshot. @returns {boolean} Includes paused clocks, whose state must survive restart. */
export function hasActiveTimers(timers) {
  return ['stopwatch', 'countdown'].some(kind => ['running', 'paused'].includes(timers[kind]?.status));
}

/**
 * Find unfinished user work without silently submitting or discarding it.
 * @param {{capture?:object,protocol?:object,inputText?:string,editorOpen?:boolean,importing?:boolean}} state Current in-memory work only.
 * @returns {string} Localized message key, or an empty string when safe to flush.
 */
export function updateBlocker({ capture = {}, protocol = {}, inputText = '', editorOpen = false, importing = false }) {
  return capture.pending || capture.draft?.trim() || protocol.dirty || protocol.latest || protocol.saving ||
    inputText.trim() || editorOpen || importing ? 'saveFirst' : '';
}

/**
 * Check acknowledged writes while the host has disabled new local interactions.
 * @param {{blocker:()=>string,flush:()=>Promise<void>,hasPending:()=>boolean,persistTimers:()=>void}} options Existing stores; no new file or storage key is created.
 * @returns {Promise<void>} Rejects on any remaining draft, write failure or unsaved generation.
 */
export async function prepareUpdateStorage({ blocker, flush, hasPending, persistTimers }) {
  if (blocker()) throw Error('unsaved_work');
  await flush();
  if (hasPending() || blocker()) throw Error('unsaved_work');
  persistTimers();
}
