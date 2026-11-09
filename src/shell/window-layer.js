/**
 * Apply the shared bubble/card window level and remember only successful changes.
 * @param {{invoke: Function, preview: boolean, read: () => boolean, save: (enabled: boolean) => void}} options Native bridge and local preference storage.
 * @returns {{snapshot: () => object, subscribe: (listener: Function) => Function, initialize: () => Promise<boolean>, setEnabled: (enabled: boolean) => Promise<boolean>}} Observable level control; startup errors leave the window at its configured normal level.
 */
export function createWindowLayer({ invoke, preview, read, save }) {
  let enabled = false, busy = false, message = '';
  const listeners = new Set();
  const snapshot = () => ({ enabled, busy, message });
  const emit = () => listeners.forEach(listener => listener(snapshot()));
  async function apply(next, remember) {
    if (busy || typeof next !== 'boolean') return false;
    busy = true; message = ''; emit();
    try {
      if (!preview) await invoke('set_always_on_top', { enabled: next });
      enabled = next;
      if (remember) {
        try { save(next); } catch { message = 'alwaysOnTopSaveError'; }
      }
      return true;
    } catch {
      message = 'alwaysOnTopError';
      return false;
    } finally { busy = false; emit(); }
  }
  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    initialize: () => apply(read() === true, false),
    setEnabled: next => apply(next, true),
  };
}
