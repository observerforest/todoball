import { normalize, viewText } from '../core.js';
import { parseTaskDocument } from './task-document.js';

// Compare the complete original item before allowing the native lock holder to
// repeat the check. Normalization would hide edited fields and old tombstones.
function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

/**
 * A single main-window pass. The native side also enforces the batch deadline,
 * task lock, exact cloud snapshot, original pending file and read-back.
 * @param {{invoke:Function,changed:Function,now?:Function,allowed?:Function,serializePending?:Function}} options Bridge, UI updates, availability and the shared task write queue.
 * @returns {object} Explicit start, offline preview and lifecycle barriers. No timers or automatic retries.
 */
export function createPendingSync({invoke, changed, now = Date.now, allowed = () => true, serializePending = run => run()}) {
  let items = [], failed = false, more = false, running = null, written = false;
  const snapshot = () => ({ items, failed, more, busy: !!running, written });
  async function process(commit) {
    written = false;
    if (commit && !allowed()) return false;
    const deadline = now() + 30000;
    failed = more = false;
    try {
      const batch = await invoke('read_pending_captures');
      if (!Array.isArray(batch) || batch.length > 32 || new Set(batch.map(it => it.id)).size !== batch.length) throw Error('invalid_batch');
      items = batch;
      more = items.length === 32;
      changed();
      if (!commit) return true;
      for (const item of batch) {
        if (!allowed() || now() >= deadline) throw Error('stopped');
        const expected = await invoke('read_text', {name:'todos.json'});
        const doc = parseTaskDocument(expected);
        const matches = doc.items.filter(old => String(old?.id) === item.id);
        if (matches.length > 1 || matches.length && !sameValue(matches[0], item)) throw Error('pending_conflict');
        if (!matches.length) doc.items.push(item);
        const view = viewText(normalize(doc));
        if (!allowed() || now() >= deadline) throw Error('stopped');
        await invoke('ack_pending_capture', { item, expected, view });
        items = items.slice(1);
        written = true;
        changed();
      }
      return true;
    } catch {
      failed = true;
      return false;
    }
  }
  let inspecting = false;
  function request(commit) {
    if (running && inspecting && commit) return running.then(() => request(true));
    if (!running) inspecting = !commit;
    if (!running) running = Promise.resolve().then(() =>
      commit ? serializePending(() => process(true)) : process(false))
      .finally(() => { running = null; changed(); });
    return running;
  }
  return { start: () => request(true), inspect: () => request(false), snapshot, settle: () => running };
}
