const MODES = ['light', 'dark', 'system'];

/**
 * Apply a remembered appearance and follow OS changes only in system mode.
 * @param {{root: HTMLElement, media: MediaQueryList, read: () => unknown, save: (mode: string) => void}} options Theme host, OS color preference and local storage access.
 * @returns {{snapshot: () => object, subscribe: (listener: Function) => Function, setMode: (mode: string) => boolean, dispose: () => void}} Theme controls; invalid or missing saved values default to system.
 */
export function createTheme({ root, media, read, save }) {
  let mode = 'system', message = '';
  try { const saved = read(); if (MODES.includes(saved)) mode = saved; } catch {}
  const listeners = new Set();
  const resolved = () => mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
  const snapshot = () => ({ mode, resolved: resolved(), message });
  function apply() {
    root.dataset.theme = resolved();
    listeners.forEach(listener => listener(snapshot()));
  }
  const onSystemChange = () => { if (mode === 'system') apply(); };
  media.addEventListener('change', onSystemChange);
  apply();
  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    setMode(next) {
      if (!MODES.includes(next)) return false;
      mode = next; message = '';
      try { save(mode); } catch { message = 'themeSaveError'; }
      apply(); return true;
    },
    dispose() { media.removeEventListener('change', onSystemChange); listeners.clear(); },
  };
}
