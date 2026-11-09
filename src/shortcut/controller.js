import { DEFAULT_SHORTCUT, normalizeShortcut, shortcutFromEvent } from './model.js';

const KEY = 'todoball.shortcut.v1';

/**
 * Register the existing toggle shortcut and an optional capture shortcut as one transaction owner.
 * @param {{invoke: (command: string, args: object) => Promise<unknown>, listen: (event: string, handler: Function) => Promise<unknown>, storage?: Storage, capture?: {storageKey: string, defaultShortcut: string}}} options Bridge, device storage and an explicitly chosen capture preference. The legacy toggle key is unchanged.
 * @returns {object} Toggle controls plus optional capture controls. Initialize once; recording and pending registrations suppress both actions, and failed changes preserve the working combination.
 */
export function createShortcuts({ invoke, listen, storage = globalThis.localStorage, capture }) {
  const entries = [];
  let owner = null, updating = false, starting = true, initialization = null;
  let recordingVersion = 0, recordingQueue = Promise.resolve(), recordingUnknown = false;
  function entry(action, storageKey, defaultShortcut) {
    const normalizedDefault = normalizeShortcut(defaultShortcut);
    if (!normalizedDefault || typeof storageKey !== 'string' || !storageKey.trim()) throw new Error('Invalid shortcut configuration');
    let saved = normalizedDefault;
    try { saved = normalizeShortcut(storage.getItem(storageKey)) || normalizedDefault; } catch {}
    const value = { action, storageKey, defaultShortcut: normalizedDefault, saved, state: { shortcut: null, pending: true, error: '' }, listeners: new Set(), captured: () => {} };
    entries.push(value); return value;
  }
  const toggle = entry(null, KEY, DEFAULT_SHORTCUT);
  if (capture?.storageKey === KEY) throw new Error('Capture and toggle preferences must be separate');
  const quick = capture ? entry('capture', capture.storageKey, capture.defaultShortcut) : null;
  const notify = () => entries.forEach(value => value.listeners.forEach(listener => listener()));
  async function change(value, next, persist = true) {
    if (value.state.pending || updating) return false;
    const shortcut = normalizeShortcut(next);
    if (!shortcut) { value.state.error = 'shortcutInvalid'; notify(); return false; }
    if (entries.some(other => other !== value && other.state.shortcut === shortcut)) {
      value.state.error = 'shortcutDuplicate'; notify(); return false;
    }
    updating = true; value.state = { ...value.state, pending: true, error: '' }; notify();
    try {
      await invoke('set_shortcut', value.action ? { shortcut, action: value.action } : { shortcut });
      value.state.shortcut = shortcut;
      if (persist) {
        try { storage.setItem(value.storageKey, shortcut); }
        catch { value.state.error = 'shortcutSaveError'; }
      }
      return true;
    } catch (error) {
      console.error('Shortcut registration failed', error);
      value.state.error = value.state.shortcut ? 'shortcutUnavailable' : 'shortcutInactive';
      return false;
    } finally {
      updating = false; value.state.pending = false; notify();
    }
  }
  async function record(value, on) {
    if (on && (starting || updating || value.state.pending)) return false;
    // An old recorder's blur/cancel must not disable a newly selected recorder.
    if (!on && owner !== value) return false;
    owner = on ? value : null;
    if (on) value.state.error = '';
    const version = ++recordingVersion;
    notify();
    // Serialize flags: a delayed "off" may never overtake a newer "on".
    recordingQueue = recordingQueue.catch(() => {}).then(async () => {
      try {
        await invoke('set_shortcut_recording', { recording: on });
        if (version === recordingVersion) recordingUnknown = false;
      } catch (error) {
        if (version === recordingVersion) {
          owner = null; recordingUnknown = true; value.state.error = 'shortcutRecordError'; notify();
        }
        console.error('Shortcut recording failed', error);
      }
    });
    await recordingQueue;
    return owner === value;
  }
  function controls(value) {
    return {
      defaultShortcut: value.defaultShortcut,
      getState: () => ({ ...value.state, pending: starting || updating || value.state.pending, recording: owner === value, anyRecording: !!owner || recordingUnknown }),
      subscribe(listener) { value.listeners.add(listener); return () => value.listeners.delete(listener); },
      onCaptured(listener) { value.captured = listener; },
      change: (next, persist = true) => change(value, next, persist),
      record: on => record(value, on),
      matches(event) {
        return !starting && !updating && !owner && !recordingUnknown && !!value.state.shortcut && shortcutFromEvent(event) === value.state.shortcut;
      },
    };
  }
  return {
    ...controls(toggle),
    capture: quick ? controls(quick) : null,
    initialize() {
      if (initialization) return initialization;
      initialization = (async () => {
        try { await listen('shortcut-recorded', event => { if (owner && !updating && !owner.state.pending) owner.captured(event.payload); }); }
        catch (error) { console.error('Shortcut listener failed', error); }
        for (const value of entries) { value.state.pending = false; await change(value, value.saved, false); }
        starting = false; notify();
      })();
      return initialization;
    },
  };
}
