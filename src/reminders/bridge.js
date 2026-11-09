/**
 * Send pending-alarm snapshots in order, coalescing redraws during a native call.
 * @param {{invoke: Function, onError: Function}} options Native bridge and diagnostic callback.
 * @returns {{replace: (list: object[]) => Promise<void>}} A serial scheduler; a failed update may be retried by the next refresh.
 */
export function createReminderBridge({ invoke, onError }) {
  let pending = null, queue = Promise.resolve(), lastSent = null;
  async function drain() {
    while (pending !== null) {
      const list = pending;
      pending = null;
      const signature = JSON.stringify(list);
      if (signature === lastSent) continue;
      try {
        await invoke('set_reminders', { list });
        lastSent = signature;
      } catch (error) {
        // Do not cache a failed handoff as successful or create an unhandled rejection.
        lastSent = null;
        onError(error);
      }
    }
  }
  return {
    replace(list) {
      pending = list.map(reminder => ({ ...reminder }));
      queue = queue.then(drain, drain);
      return queue;
    },
  };
}
