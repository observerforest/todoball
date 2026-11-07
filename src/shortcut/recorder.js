import { t, translatePage } from '../i18n/index.js';
import { DEFAULT_SHORTCUT, formatShortcut, shortcutFromEvent } from './model.js';

/**
 * Render a keyboard shortcut recorder with cancel, restore-default and registration feedback.
 * @param {{root: HTMLElement, shortcuts: object, preview: boolean}} options Recorder host, shortcut service and preview indicator.
 * @returns {{refresh: () => void}} Translation refresh control.
 */
export function createShortcutRecorder({ root, shortcuts, preview }) {
  const mac = /Mac/.test(navigator.platform);
  let invalid = false;
  root.innerHTML = `
    <p id="shortcut-label" class="setting-title" data-i18n="shortcutSetting"></p>
    <p class="setting-help" data-i18n="shortcutHelp"></p>
    <div class="shortcut-controls">
      <button id="shortcut-record" type="button" aria-labelledby="shortcut-label" aria-describedby="shortcut-message"></button>
      <button id="shortcut-reset" type="button" data-i18n="shortcutReset"></button>
    </div>
    <p id="shortcut-message" class="setting-help shortcut-message" role="status"></p>
  `;
  const button = root.querySelector('#shortcut-record');
  const reset = root.querySelector('#shortcut-reset');
  const message = root.querySelector('#shortcut-message');
  function refresh() {
    translatePage(root);
    const state = shortcuts.getState();
    button.textContent = state.pending ? t('shortcutApplying') : state.recording ? t('shortcutListening') : formatShortcut(state.shortcut, mac);
    button.setAttribute('aria-pressed', String(state.recording));
    button.disabled = state.pending;
    reset.disabled = state.pending || state.recording || state.shortcut === DEFAULT_SHORTCUT;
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
  reset.addEventListener('click', () => { invalid = false; void shortcuts.change(DEFAULT_SHORTCUT); });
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
