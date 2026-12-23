import { storageBlockMessage } from './status.js';
import { merge } from '../core.js';

/**
 * Recover unavailable task files without reinitializing the app or consuming imports early.
 * @param {{repository: object, getData: Function, setData: Function, readLegacy: Function, clearLegacy: Function, initializeContext?: Function, onReady?: Function, onWaiting?: Function, report?: Function, schedule?: Function, cancel?: Function}} options Repository, migration hooks, UI callbacks and retry scheduler.
 * @returns {{start: Function, reload: Function, unavailable: Function, dispose: Function}} start/reload resolve readiness; retries last only while this lifecycle is active.
 */
export function createTaskLifecycle({ repository, getData, setData, readLegacy, clearLegacy,
  initializeContext = async () => {}, onReady = () => {}, onWaiting = () => {}, report = console.error,
  schedule = callback => setTimeout(callback, 1500), cancel = clearTimeout }) {
  let running = null, again = false, retry = null, disposed = false, schemaGeneration = 0;
  function clearRetry() { if (retry !== null) cancel(retry); retry = null; }
  function unavailable(error) {
    if (disposed) return;
    onWaiting(error);
    // The directory watcher reports both disappearance and recovery of a selected cloud.
    if (['cloud_offline','cloud_edit_conflict'].includes(error?.message ?? error)) { clearRetry(); return; }
    if (storageBlockMessage(error)) { schemaGeneration++; clearRetry(); return; }
    if (retry === null) retry = schedule(() => { retry = null; void reload(); });
  }
  async function recover() {
    const generation = schemaGeneration;
    try {
      const snapshot = await repository.read();
      if (generation !== schemaGeneration) return false;
      setData(merge(snapshot.data, getData()));
      const legacy = readLegacy();
      if (Array.isArray(legacy) && legacy.length) {
        setData(merge(getData(), { items: legacy }));
        await repository.save();
        if (generation !== schemaGeneration) return false;
        clearLegacy(); // Keep the old copy until the compare-and-swap save succeeds.
      }
      await repository.flush();
      if (generation !== schemaGeneration) return false;
      clearRetry();
      onReady(legacy?.length ? getData().items : snapshot.data.items);
      return true;
    } catch (error) {
      unavailable(error);
      return false;
    }
  }
  function reload() {
    if (disposed) return Promise.resolve(false);
    if (running) { again = true; return running; }
    clearRetry();
    running = (async () => {
      let ready;
      // Transient failures already scheduled a retry. A version refusal waits only for file changes.
      do { again = false; ready = await recover(); } while (again && (ready || retry === null) && !disposed);
      return ready;
    })().finally(() => { running = null; });
    return running;
  }
  return {
    start() {
      // A placeholder or failed task read must never prevent loading the agent protocol.
      void Promise.resolve().then(initializeContext).catch(report);
      return reload();
    },
    reload, unavailable,
    dispose() { disposed = true; clearRetry(); },
  };
}
