import { t } from '../i18n/index.js';
import { MAX_NOTES_LENGTH } from './model.js';

/**
 * Present an opt-in rule separately from the user's free-form notes.
 * @param {HTMLElement} root Host inside the protocol page.
 * @param {{snapshot: Function, setAutoCollect: Function}} editor Shared revision-checked editor.
 * @returns {{refresh: (state: object) => void}} Refreshes saved state, busy state and translated labels.
 */
export function createAutoCollect(root, editor) {
  root.innerHTML = `
    <div class="setting-row protocol-auto-collect-row">
      <div class="setting-copy">
        <p id="protocol-auto-collect-label" class="setting-title" data-i18n="protocolAutoCollect"></p>
        <p id="protocol-auto-collect-help" class="setting-help" data-i18n="protocolAutoCollectHelp"></p>
      </div>
      <button id="protocol-auto-collect" type="button" class="setting-switch" role="switch" aria-labelledby="protocol-auto-collect-label" aria-describedby="protocol-auto-collect-help protocol-auto-collect-note" aria-checked="false" disabled>
        <span class="setting-switch-track" aria-hidden="true"></span>
        <span class="setting-switch-value" aria-hidden="true"></span>
      </button>
    </div>
    <p id="protocol-auto-collect-note" class="protocol-help" data-i18n="protocolAutoCollectNote"></p>
  `;
  const button = root.querySelector('button');
  button.addEventListener('click', () => { void editor.setAutoCollect(!editor.snapshot().base.autoCollect); });
  return {
    refresh(state) {
      button.setAttribute('aria-checked', String(state.base.autoCollect ?? false));
      button.disabled = !state.loaded || state.loading || state.saving || !!state.latest || state.base.notes.length > MAX_NOTES_LENGTH;
      button.querySelector('.setting-switch-value').textContent = t(state.base.autoCollect ? 'enabled' : 'disabled');
    },
  };
}
