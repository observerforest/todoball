/**
 * Refresh tasks and await phone imports without starting overlapping manual runs.
 * @param {{reload: Function, importInbox: Function, importCaptures: Function, captureIssue: Function, canSync: Function}} options Existing storage/import operations; no cloud account or permission changes.
 * @returns {{request: Function, snapshot: Function, subscribe: Function}} Observable in-memory progress. Success means available files were processed, not that iCloud has delivered every remote change.
 */
export function createDataSync({ reload, importInbox, importCaptures, captureIssue, canSync }) {
  let phase = 'idle', running = null;
  const listeners = new Set();
  const snapshot = () => ({ phase });
  const emit = () => listeners.forEach(listener => listener(snapshot()));
  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    request() {
      if (running) return running;
      if (!canSync()) return Promise.resolve(false);
      phase = 'syncing';
      running = Promise.resolve().then(async () => {
        if (!await reload()) throw Error('data_not_ready');
        const results = await Promise.allSettled([importInbox(), importCaptures()]);
        const issue = captureIssue();
        if (results.some(result => result.status === 'rejected' || result.value === false) || issue?.failed || issue?.invalid) {
          throw Error('import_incomplete');
        }
        phase = 'success';
        return true;
      }).catch(() => { phase = 'error'; return false; })
        .finally(() => { running = null; emit(); });
      emit();
      return running;
    },
  };
}
