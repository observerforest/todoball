import { t, translatePage } from '../i18n/index.js';
import { DEFAULT_SHORTCUT, formatShortcut, shortcutFromEvent } from './model.js';

/**
 * Render a keyboard shortcut recorder with cancel, restore-default and registration feedback.
 * @param {{root: HTMLElement, shortcuts: object, preview: boolean, kind?: 'toggle'|'capture'}} options Recorder host, shortcut service, preview indicator and action label; each action gets distinct element IDs.
 * @returns {{refresh: () => void}} Translation refresh control.
 */
export function createShortcutRecorder({ root, shortcuts, preview, kind = 'toggle' }) {
  const mac = /Mac/.test(navigator.platform);
  let invalid = false;
  const defaultShortcut = shortcuts.defaultShortcut || DEFAULT_SHORTCUT;
  const prefix = kind === 'capture' ? 'capture-shortcut' : 'shortcut';
  root.innerHTML = `
    <p class="setting-title shortcut-label"></p>
    <p class="setting-help shortcut-description"></p>
    <div class="shortcut-controls">
      <button class="shortcut-record" type="button"></button>
      <button class="shortcut-reset" type="button" data-i18n="shortcutReset"></button>
    </div>
    <p class="setting-help shortcut-message" role="status"></p>
  `;
  const button = root.querySelector('.shortcut-record');
  const reset = root.querySelector('.shortcut-reset');
  const message = root.querySelector('.shortcut-message');
  const label = root.querySelector('.shortcut-label');
  label.id = `${prefix}-label`; button.id = `${prefix}-record`; reset.id = `${prefix}-reset`; message.id = `${prefix}-message`;
  label.dataset.i18n = kind === 'capture' ? 'captureShortcutSetting' : 'shortcutSetting';
  root.querySelector('.shortcut-description').dataset.i18n = kind === 'capture' ? 'captureShortcutHelp' : 'shortcutHelp';
  button.setAttribute('aria-labelledby', label.id); button.setAttribute('aria-describedby', message.id);
  function refresh() {
    translatePage(root);
    const state = shortcuts.getState();
    button.textContent = state.pending ? t('shortcutApplying') : state.recording ? t('shortcutListening') : formatShortcut(state.shortcut, mac);
    button.setAttribute('aria-pressed', String(state.recording));
    button.disabled = state.pending;
    reset.disabled = state.pending || state.recording || state.shortcut === defaultShortcut;
    const key = invalid ? 'shortcutInvalid' : state.error || (state.recording ? 'shortcutCaptureHelp' : preview ? 'shortcutPreview' : 'shortcutReady');
    message.textContent = t(key);
    message.classList.toggle('error', invalid || !!state.error);
  }
  async function cancel() { invalid = false; await shortcuts.record(false); refresh(); }
  async function commit(shortcut) {
    if (!shortcuts.getState().recording || shortcuts.getState().pending) return;
    invalid = false;
    await shortcuts.change(shortcut);
    await shortcuts.record(false);
    refresh();
  }
  button.addEventListener('click', async () => {
    invalid = false;
    await shortcuts.record(!shortcuts.getState().recording);
    refresh();
  });
  reset.addEventListener('click', () => { invalid = false; void shortcuts.change(defaultShortcut); });
  document.addEventListener('keydown', event => {
    const state = shortcuts.getState();
    if (!state.recording) return;
    if (event.code === 'Tab') { void cancel(); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (state.pending || event.repeat || event.isComposing) return;
    if (event.code === 'Escape') { void cancel(); return; }
    if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) return;
    const shortcut = shortcutFromEvent(event);
    if (!shortcut) { invalid = true; refresh(); return; }
    void commit(shortcut);
  }, true);
  document.addEventListener('pointerdown', event => {
    if (shortcuts.getState().recording && !root.contains(event.target)) void cancel();
  }, true);
  window.addEventListener('blur', () => { if (shortcuts.getState().recording) void cancel(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && shortcuts.getState().recording) void cancel(); });
  shortcuts.onCaptured(shortcut => { void commit(shortcut); });
  shortcuts.subscribe(refresh);
  refresh();
  return { refresh };
}
