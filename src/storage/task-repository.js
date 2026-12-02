import { isNewerTaskSchema, parseTaskDocument, serializeTaskDocument } from './task-document.js';
import { emptyData, normalize, merge, viewText, touch } from '../core.js';

/**
 * Read parsed tasks and the exact file version used by compare-and-swap.
 * @param {Function} invoke Native or preview command bridge; unavailable reads reject.
 * @returns {Promise<{raw: string|null, data: object}>} Missing files are empty; malformed files reject.
 */
export async function readTaskSnapshot(invoke) {
  const raw = await invoke('read_text', { name: 'todos.json' });
  if (raw == null) return { raw: null, data: emptyData() };
  return { raw, data: normalize(parseTaskDocument(raw)) };
}

/**
 * Serialize local saves and retry changed disk versions without losing in-flight edits.
 * Failed edits remain pending in memory only; callers must keep the app open for recovery.
 * @param {{invoke: Function, getData: Function, setData: Function, onSaved?: Function, onUnavailable?: Function, wait?: Function, attempts?: number}} options Data access, lifecycle callbacks and bounded retry controls.
 * @returns {{read: Function, save: Function, flush: Function, drainForUpdate: Function, add: Function, patchIf: Function, transact: Function, hasPending: Function}} Adds are acknowledged after storage, deduplicated by ID and serialized with ordinary saves. Failed writes reject without adding the draft to memory.
 */
export function createTaskRepository({ invoke, getData, setData, onSaved = () => {}, onUnavailable = () => {},
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 5 }) {
  let requested = 0, saved = 0, queue = Promise.resolve();
  const operations = new Set();
  function handleSchemaError(error) {
    if (!isNewerTaskSchema(error)) return;
    // Edits targeting an incompatible store must never be replayed after a switch.
    saved = requested;
    onUnavailable(error);
  }
  function write(snapshot, candidate) {
    return invoke('write_data_if_unchanged', {
      json: serializeTaskDocument(snapshot.raw, candidate), view: viewText(candidate), expected: snapshot.raw,
    });
  }
  function track(result) {
    operations.add(result);
    result.then(() => operations.delete(result), error => {
      operations.delete(result);
      handleSchemaError(error);
    });
    return result;
  }
  async function commit() {
    if (saved === requested) return;
    const generation = requested;
    try {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const snapshot = await readTaskSnapshot(invoke);
        const candidate = merge(snapshot.data, getData());
        try {
          await write(snapshot, candidate);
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
      if (!isNewerTaskSchema(error)) onUnavailable(error);
      throw error;
    }
  }
  function flush() {
    queue = queue.catch(() => {}).then(commit);
    return track(queue);
  }
  async function add(item) {
    await commit();
    for (let attempt = 0; attempt < attempts; attempt++) {
      const snapshot = await readTaskSnapshot(invoke);
      const candidate = merge(snapshot.data, getData());
      // A previous write may have succeeded before its acknowledgement was lost.
      // Preserve subsequent edits to that identity instead of inserting it again.
      if (snapshot.data.items.some(existing => existing.id === item.id)) {
        setData(candidate); onSaved(); return;
      }
      candidate.items.push(item);
      try {
        await write(snapshot, candidate);
      } catch (error) {
        if (!['data_conflict', 'data_busy'].some(code => String(error).includes(code)) || attempt + 1 === attempts) throw error;
        await wait(25 * (attempt + 1)); continue;
      }
      setData(merge(candidate, getData())); onSaved(); return;
    }
    throw new Error('data_busy');
  }
  async function patch(id, expected, changes) {
    await commit();
    for (let attempt = 0; attempt < attempts; attempt++) {
      const snapshot = await readTaskSnapshot(invoke);
      const candidate = merge(snapshot.data, getData());
      const item = candidate.items.find(item => item.id === id);
      if (!item || Object.entries(expected).some(([key, value]) => item[key] !== value)) {
        setData(candidate); onSaved(); return false;
      }
      touch(item, changes);
      try {
        await write(snapshot, candidate);
      } catch (error) {
        if (!['data_conflict', 'data_busy'].some(code => String(error).includes(code)) || attempt + 1 === attempts) throw error;
        await wait(25 * (attempt + 1)); continue;
      }
      setData(merge(candidate, getData())); onSaved(); return true;
    }
    return false;
  }
  async function transact(propose) {
    await commit();
    for (let attempt = 0; attempt < attempts; attempt++) {
      const snapshot = await readTaskSnapshot(invoke);
      const candidate = merge(snapshot.data, getData());
      // Returning null is an observation-only transaction (e.g. iCloud has
      // not delivered the source task); it must not emit a save or sync event.
      const patches = propose(candidate.items, snapshot.data.items);
      if (patches === null) return 0;
      if (!patches.length) { setData(candidate); onSaved(); return 0; }
      const generation = requested;
      const localRevisions = new Map(getData().items.map(item => [item.id, item.updatedAt]));
      const patchRevisions = new Map();
      for (const { id, changes } of patches) {
        const item = candidate.items.find(item => item.id === id);
        if (!item) throw new Error('task_not_found');
        touch(item, changes);
        patchRevisions.set(id, item.updatedAt);
      }
      try {
        await write(snapshot, candidate);
      } catch (error) {
        if (!['data_conflict', 'data_busy'].some(code => String(error).includes(code)) || attempt + 1 === attempts) throw error;
        await wait(25 * (attempt + 1)); continue;
      }
      const latest = getData();
      // A user edit may have arrived while the native transaction awaited
      // its receipt. If both clocks chose the same revision, keep the later
      // local edit and let its already queued save win the next disk merge.
      if (requested !== generation) {
        for (const item of latest.items) {
          const persisted = patchRevisions.get(item.id);
          if (persisted !== undefined && localRevisions.get(item.id) !== item.updatedAt && item.updatedAt <= persisted) {
            item.updatedAt = persisted + 1;
          }
        }
      }
      setData(merge(candidate, latest)); onSaved(); return patches.length;
    }
    return 0;
  }
  return {
    async read() {
      try { return await readTaskSnapshot(invoke); }
      catch (error) { handleSchemaError(error); throw error; }
    },
    save() { requested++; return flush(); },
    flush,
    /** @returns {Promise<void>} Strict acknowledgement for shutdown: failed in-flight edits must block installation, even if a later queue entry succeeds. The caller prevents new local edits. */
    async drainForUpdate() {
      const results = await Promise.allSettled([queue, ...operations]);
      for (const result of results) {
        if (result.status === 'rejected' && !isNewerTaskSchema(result.reason)) throw result.reason;
      }
      await commit();
      if (saved !== requested || operations.size) throw Error('unsaved_work');
    },
    add(item) {
      const result = queue.catch(() => {}).then(() => add(item));
      queue = result; return track(result);
    },
    patchIf(id, expected, changes) {
      const result = queue.catch(() => {}).then(() => patch(id, expected, changes));
      queue = result; return track(result);
    },
    transact(propose) {
      const result = queue.catch(() => {}).then(() => transact(propose));
      queue = result; return track(result);
    },
    hasPending: () => requested > saved,
  };
}
