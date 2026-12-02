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
 * @returns {{read: Function, save: Function, flush: Function, drainForUpdate: Function, drainForQuit: Function, add: Function, patchIf: Function, transact: Function, hasPending: Function}} Adds are acknowledged after storage, deduplicated by ID and serialized with ordinary saves. Failed writes reject without adding the draft to memory.
 */
export function createTaskRepository({ invoke, getData, setData, onSaved = () => {}, onUnavailable = () => {},
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 5 }) {
  let requested = 0, saved = 0, queue = Promise.resolve();
  const operations = new Map();
  const rejectedEdits = new Set();
  let quitting = null, schemaGeneration = 0;
  function handleSchemaError(error) {
    if (!isNewerTaskSchema(error)) return;
    // Edits targeting an incompatible store must never be replayed after a switch.
    saved = requested;
    rejectedEdits.clear();
    schemaGeneration++;
    onUnavailable(error);
  }
  function write(snapshot, candidate) {
    return invoke('write_data_if_unchanged', {
      json: serializeTaskDocument(snapshot.raw, candidate), view: viewText(candidate), expected: snapshot.raw,
    });
  }
  function track(result, retry = null) {
    operations.set(result, retry);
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
  async function transact(propose, rememberFailure) {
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
        const before = item.updatedAt;
        touch(item, changes);
        patchRevisions.set(id, { before, after: item.updatedAt });
      }
      try {
        await write(snapshot, candidate);
      } catch (error) {
        if (!['data_conflict', 'data_busy'].some(code => String(error).includes(code)) || attempt + 1 === attempts) {
          // A quit retry may happen much later. It may finish only the original
          // batch and must leave later edits (including a lost acknowledgement) intact.
          rememberFailure(items => {
            const unchanged = new Set(items.filter(item => patchRevisions.get(item.id)?.before === item.updatedAt).map(item => item.id));
            return patches.filter(patch => unchanged.has(patch.id));
          });
          throw error;
        }
        await wait(25 * (attempt + 1)); continue;
      }
      const latest = getData();
      // A user edit may have arrived while the native transaction awaited
      // its receipt. If both clocks chose the same revision, keep the later
      // local edit and let its already queued save win the next disk merge.
      if (requested !== generation) {
        for (const item of latest.items) {
          const persisted = patchRevisions.get(item.id)?.after;
          if (persisted !== undefined && localRevisions.get(item.id) !== item.updatedAt && item.updatedAt <= persisted) {
            item.updatedAt = persisted + 1;
          }
        }
      }
      setData(merge(candidate, latest)); onSaved(); return patches.length;
    }
    return 0;
  }
  // Only guarded patches and transactions that were in flight during quit need an
  // explicit retry here. Ordinary edits stay in the pending generation; the capture
  // session owns additions and reuses its original ID on retry.
  function enqueue(action, retry = null) {
    queue = queue.catch(() => {}).then(action);
    return track(queue, retry);
  }
  async function drainEdits() {
    for (const retry of rejectedEdits) enqueue(retry, retry);
    rejectedEdits.clear();
    if (requested > saved && !operations.size) flush();
    while (operations.size) {
      const generation = schemaGeneration;
      const current = [...operations];
      const results = await Promise.allSettled(current.map(([result]) => result));
      let failure = null;
      for (const [index, result] of results.entries()) {
        if (result.status !== 'rejected') continue;
        const retry = current[index][1];
        if (retry && generation === schemaGeneration) rejectedEdits.add(retry);
        if (!failure) failure = result;
      }
      if (failure) throw failure.reason;
      if (requested > saved) flush();
    }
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
      const results = await Promise.allSettled([queue, ...operations.keys()]);
      for (const result of results) {
        if (result.status === 'rejected' && !isNewerTaskSchema(result.reason)) throw result.reason;
      }
      await commit();
      if (saved !== requested || operations.size) throw Error('unsaved_work');
    },
    /** @returns {Promise<void>} Join active saves. A later quit attempt retries failed edits against the current disk snapshot. The caller blocks new input during shutdown. */
    drainForQuit() {
      if (!quitting) quitting = drainEdits().finally(() => { quitting = null; });
      return quitting;
    },
    add(item) { return enqueue(() => add(item)); },
    patchIf(id, expected, changes) {
      const action = () => patch(id, expected, changes);
      return enqueue(action, action);
    },
    transact(propose) {
      let intent = propose;
      const action = () => transact(intent, failed => { intent = failed; });
      return enqueue(action, action);
    },
    hasPending: () => requested > saved,
  };
}
