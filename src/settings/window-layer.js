import { t, translatePage } from '../i18n/index.js';

/**
 * Render the optional always-on-top setting with native failure feedback.
 * @param {{root: HTMLElement, layer: object, preview: boolean}} options Settings row and window-level controller.
 * @returns {{refresh: () => void}} Refresh translations without changing the window level.
 */
export function createWindowLayerSetting({ root, layer, preview }) {
  root.innerHTML = `
    <div class="setting-copy">
      <p id="always-on-top-label" class="setting-title" data-i18n="alwaysOnTop"></p>
      <p id="always-on-top-help" class="setting-help" data-i18n="alwaysOnTopHelp"></p>
      <p class="setting-help" data-i18n="alwaysOnTopPreview" hidden></p>
      <p id="always-on-top-status" class="setting-help setting-error" role="status" aria-live="polite" hidden></p>
    </div>
    <button id="always-on-top" type="button" class="setting-switch" role="switch" aria-labelledby="always-on-top-label" aria-describedby="always-on-top-help always-on-top-status" aria-checked="false">
      <span class="setting-switch-track" aria-hidden="true"></span>
      <span class="setting-switch-value" aria-hidden="true"></span>
    </button>`;
  root.querySelector('[data-i18n="alwaysOnTopPreview"]').hidden = !preview;
  const button = root.querySelector('#always-on-top');
  const status = root.querySelector('#always-on-top-status');
  function refresh() {
    translatePage(root);
    const state = layer.snapshot();
    button.setAttribute('aria-checked', String(state.enabled));
    button.disabled = state.busy;
    button.querySelector('.setting-switch-value').textContent = t(state.enabled ? 'enabled' : 'disabled');
    status.hidden = !state.message;
    status.textContent = state.message ? t(state.message) : '';
  }
  button.addEventListener('click', () => { void layer.setEnabled(!layer.snapshot().enabled); });
  layer.subscribe(refresh);
  return { refresh };
}
