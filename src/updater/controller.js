/**
 * Coordinate one startup check and explicitly requested, serialized updates.
 * @param {{available:boolean,readEnabled:()=>boolean,saveEnabled:(enabled:boolean)=>void,native:{check:Function,download:Function,install:Function,restart:Function},blocker:()=>string,activeTimers:()=>boolean,prepare:()=>Promise<void>,lock:(locked:boolean)=>void,schedule?:Function}} options Native methods never receive URLs, signatures or keys from the view. All state except the approved preference is session-only.
 * @returns {object} Observable controls; failed installation is never retried automatically.
 */
export function createUpdater({ available, readEnabled, saveEnabled, native, blocker, activeTimers, prepare, lock, schedule = setTimeout }) {
  let state = { phase: 'idle', update: null, message: '' }, started = false;
  const listeners = new Set();
  const snapshot = () => ({ ...state, update: state.update && { ...state.update }, enabled: readEnabled(), available });
  const emit = () => listeners.forEach(listener => listener(snapshot()));
  const busy = () => ['checking', 'downloading', 'installing', 'restarting'].includes(state.phase);
  const patch = values => { state = { ...state, ...values }; emit(); };
  async function check(manual = true) {
    if (!available) { if (manual) patch({ message: 'desktopOnly' }); return; }
    if (busy() || state.phase === 'restartRequired' || state.phase === 'confirm') return;
    patch({ phase: 'checking', message: '' });
    try { patch({ update: await native.check(), phase: 'idle', message: manual ? 'checked' : '' }); }
    catch { patch({ phase: 'idle', update: null, message: manual ? 'checkFailed' : '' }); }
  }
  async function restart() {
    if (state.phase !== 'restartRequired') return;
    lock(true); patch({ phase: 'restarting', message: '' });
    try { await prepare(); await native.restart(); }
    catch { patch({ message: 'restartRequired' }); }
    finally { patch({ phase: 'restartRequired' }); lock(false); }
  }
  async function install(confirmed = false) {
    if (!available || !state.update || busy() || state.phase === 'restartRequired') return;
    const blocked = blocker();
    if (blocked) { patch({ phase: 'idle', message: blocked }); return; }
    if (activeTimers() && !(confirmed && state.phase === 'confirm')) { patch({ phase: 'confirm', message: '' }); return; }
    lock(true); patch({ phase: 'downloading', message: '' });
    let step = 'save';
    try {
      await prepare();
      step = 'download'; await native.download(); // Native download verifies the signature before returning.
      step = 'save'; await prepare(); // Recheck after network I/O, before Windows can exit.
      step = 'install'; patch({ phase: 'installing' }); await native.install();
      step = 'restart'; patch({ phase: 'restarting' }); await native.restart();
      patch({ phase: 'restartRequired', message: 'restartRequired' });
    } catch {
      patch({ phase: step === 'restart' ? 'restartRequired' : 'idle', update: step === 'restart' ? state.update : null, message: step === 'restart' ? 'restartRequired' : step === 'save' ? 'saveFailed' : 'updateFailed' });
    } finally { lock(false); }
  }
  return {
    snapshot, check, install, restart,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    start() {
      if (started) return;
      started = true;
      if (available && readEnabled()) schedule(() => readEnabled() ? check(false) : undefined, 30_000);
    },
    setEnabled(enabled) {
      if (busy()) return;
      try { saveEnabled(enabled === true); patch({ message: '' }); }
      catch { patch({ message: 'saveFailed' }); }
    },
    cancel() { if (state.phase === 'confirm') patch({ phase: 'idle', message: '' }); },
  };
}
