import { DEFAULT_SHORTCUT, normalizeShortcut, shortcutFromEvent } from './model.js';

const KEY = 'floattodo.shortcut.v1';

/**
 * Apply shortcuts transactionally through the desktop bridge and remember successful choices.
 * @param {{invoke: (command: string, args: object) => Promise<unknown>, listen: (event: string, handler: Function) => Promise<unknown>, storage?: Storage}} options Native bridge or preview adapter and local persistence.
 * @returns {object} Shortcut state, recording, matching and subscription controls.
 */
export function createShortcuts({ invoke, listen, storage = globalThis.localStorage }) {
  let saved = DEFAULT_SHORTCUT;
  try { saved = normalizeShortcut(storage.getItem(KEY)) || DEFAULT_SHORTCUT; } catch {}
  let state = { shortcut: null, pending: true, recording: false, error: '' };
  const listeners = new Set();
  let captured = () => {};
  let recordingVersion = 0;
  const notify = () => listeners.forEach(listener => listener());
  async function change(value, persist = true) {
    if (state.pending) return false;
    const shortcut = normalizeShortcut(value);
    if (!shortcut) { state = { ...state, error: 'shortcutInvalid' }; notify(); return false; }
    state = { ...state, pending: true, error: '' }; notify();
    try {
      await invoke('set_shortcut', { shortcut });
      state = { ...state, shortcut };
      if (persist) {
        try { storage.setItem(KEY, shortcut); }
        catch { state = { ...state, error: 'shortcutSaveError' }; }
      }
      return true;
    } catch (error) {
      console.error('Shortcut registration failed', error);
      state = { ...state, error: state.shortcut ? 'shortcutUnavailable' : 'shortcutInactive' };
      return false;
    } finally {
      state = { ...state, pending: false }; notify();
    }
  }
  async function record(on) {
    const version = ++recordingVersion;
    state = { ...state, recording: on, error: on ? '' : state.error }; notify();
    try { await invoke('set_shortcut_recording', { recording: on }); }
    catch (error) {
      if (version === recordingVersion) {
        state = { ...state, recording: false, error: 'shortcutRecordError' }; notify();
      }
      console.error('Shortcut recording failed', error);
    }
    return state.recording;
  }
  return {
    getState: () => ({ ...state }),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    onCaptured(listener) { captured = listener; },
    async initialize() {
      try { await listen('shortcut-recorded', event => { if (state.recording && !state.pending) captured(event.payload); }); }
      catch (error) { console.error('Shortcut listener failed', error); }
      state = { ...state, pending: false };
      await change(saved, false);
    },
    change, record,
    matches(event) { return !state.recording && !state.pending && !!state.shortcut && shortcutFromEvent(event) === state.shortcut; },
  };
}
