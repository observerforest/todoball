import { merge } from '../core.js';

/**
 * Recover unavailable task files without reinitializing the app or consuming imports early.
 * @param {{repository: object, getData: Function, setData: Function, readLegacy: Function, clearLegacy: Function, initializeContext?: Function, onReady?: Function, onWaiting?: Function, report?: Function, schedule?: Function, cancel?: Function}} options Repository, migration hooks, UI callbacks and retry scheduler.
 * @returns {{start: Function, reload: Function, unavailable: Function, dispose: Function}} start/reload resolve readiness; retries last only while this lifecycle is active.
 */
export function createTaskLifecycle({ repository, getData, setData, readLegacy, clearLegacy,
  initializeContext = async () => {}, onReady = () => {}, onWaiting = () => {}, report = console.error,
  schedule = callback => setTimeout(callback, 1500), cancel = clearTimeout }) {
  let running = null, again = false, retry = null, disposed = false;
  function clearRetry() { if (retry !== null) cancel(retry); retry = null; }
  function unavailable(error) {
    if (disposed) return;
    onWaiting(error);
    if (retry === null) retry = schedule(() => { retry = null; void reload(); });
  }
  async function recover() {
    try {
      const snapshot = await repository.read();
      setData(merge(snapshot.data, getData()));
      const legacy = readLegacy();
      if (Array.isArray(legacy) && legacy.length) {
        setData(merge(getData(), { items: legacy }));
        await repository.save();
        clearLegacy(); // Keep the old copy until the compare-and-swap save succeeds.
      }
      await repository.flush();
      clearRetry();
      onReady();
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
      do { again = false; ready = await recover(); } while (again && ready && !disposed);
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
