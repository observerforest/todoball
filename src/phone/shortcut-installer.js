/**
 * Prepare a signed shortcut once per language at startup, with explicit retries.
 * @param {{invoke: Function, preview: boolean}} options Native bridge and browser-preview boundary.
 * @returns {{snapshot: (language: string) => object, subscribe: (listener: Function) => void, ensure: (language: string) => Promise<void>, retry: (language: string) => Promise<void>, download: (language: string) => Promise<void>}} Preparation state; previews never write native files.
 */
export function createShortcutInstaller({ invoke, preview }) {
  const states = new Map(), pending = new Map(), listeners = new Set();
  const snapshot = language => ({ phase: preview ? 'preview' : 'idle', path: null, ...states.get(language) });
  function publish(language, state) {
    states.set(language, state);
    for (const listener of listeners) listener();
  }
  function run(language, command) {
    if (preview) return Promise.resolve();
    if (pending.has(language)) return pending.get(language);
    const work = Promise.resolve().then(async () => {
      publish(language, { phase: 'pending', path: null });
      try {
        const result = await invoke(command, { language });
        const ready = typeof result?.path === 'string' && result.path.length > 0;
        if (result?.updated !== undefined && typeof result.updated !== 'boolean') throw new Error('invalid_shortcut_result');
        if (result?.updated && (!ready || result.icloud !== true || command !== 'prepare_phone_shortcut')) throw new Error('invalid_shortcut_result');
        if (!ready && (result?.icloud !== false || command === 'export_phone_shortcut')) throw new Error('invalid_shortcut_result');
        publish(language, { phase: result.updated ? 'updated' : result.icloud ? 'cloud' : ready ? 'downloaded' : 'local', path: result.path });
      } catch (error) {
        const partial = command === 'prepare_phone_shortcut' && ['shortcut_prepare_failed:updated', 'shortcut_exists:updated'].includes(String(error));
        publish(language, { ...(partial ? { updated: true } : {}), phase: String(error).includes('shortcut_exists') ? 'conflict' : 'error', path: null });
      }
    }).finally(() => pending.delete(language));
    pending.set(language, work);
    return work;
  }
  return {
    snapshot,
    subscribe: listener => listeners.add(listener),
    ensure: language => pending.get(language) || (states.has(language) ? Promise.resolve() : run(language, 'prepare_phone_shortcut')),
    retry: language => run(language, 'prepare_phone_shortcut'),
    download: language => run(language, 'export_phone_shortcut'),
  };
}
