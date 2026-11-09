import { emptyData, normalize, merge, viewText } from '../core.js';

/**
 * Read parsed tasks and the exact file version used by compare-and-swap.
 * @param {Function} invoke Native or preview command bridge; unavailable reads reject.
 * @returns {Promise<{raw: string|null, data: object}>} Missing files are empty; malformed files reject.
 */
export async function readTaskSnapshot(invoke) {
  const raw = await invoke('read_text', { name: 'todos.json' });
  if (raw == null) return { raw: null, data: emptyData() };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('data_not_ready'); }
  if (!Array.isArray(parsed?.items)) throw new Error('data_not_ready');
  return { raw, data: normalize(parsed) };
}

/**
 * Serialize local saves and retry changed disk versions without losing in-flight edits.
 * Failed edits remain pending in memory only; callers must keep the app open for recovery.
 * @param {{invoke: Function, getData: Function, setData: Function, onSaved?: Function, onUnavailable?: Function, wait?: Function, attempts?: number}} options Data access, lifecycle callbacks and bounded retry controls.
 * @returns {{read: Function, save: Function, flush: Function, hasPending: Function}} save marks an edit; flush retries pending edits. Both reject on failure.
 */
export function createTaskRepository({ invoke, getData, setData, onSaved = () => {}, onUnavailable = () => {},
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 5 }) {
  let requested = 0, saved = 0, queue = Promise.resolve();
  async function commit() {
    if (saved === requested) return;
    const generation = requested;
    try {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const snapshot = await readTaskSnapshot(invoke);
        const candidate = merge(snapshot.data, getData());
        try {
          await invoke('write_data_if_unchanged', {
            json: JSON.stringify(candidate, null, 1), view: viewText(candidate), expected: snapshot.raw,
          });
        } catch (error) {
          if (!['data_conflict', 'data_busy'].some(code => String(error).includes(code)) || attempt + 1 === attempts) throw error;
          await wait(25 * (attempt + 1));
          continue;
        }
        // A user action may have changed memory while native I/O was pending.
        setData(merge(candidate, getData()));
        saved = generation;
        onSaved();
        return;
      }
    } catch (error) {
      onUnavailable(error);
      throw error;
    }
  }
  function flush() {
    queue = queue.catch(() => {}).then(commit);
    return queue;
  }
  return {
    read: () => readTaskSnapshot(invoke),
    save() { requested++; return flush(); },
    flush,
    hasPending: () => requested > saved,
  };
}
