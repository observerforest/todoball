import { t, translatePage } from '../i18n/index.js';
import { stopPointDefaults } from '../timer/stop-point.js';

/**
 * Edit immediately saved defaults without touching an existing stopwatch run.
 * @param {{root:HTMLElement,read:()=>object,save:(value:object)=>void}} options Settings host and local preference access.
 * @returns {{refresh:()=>void}} Retranslate and refresh retained settings; failed saves are shown inline.
 */
export function createStopPointSetting({ root, read, save }) {
  root.innerHTML = `
    <div class="stop-default-heading">
      <p id="default-stop-point-label" class="setting-title" data-i18n="defaultStopPoint"></p>
      <button id="default-stop-point-toggle" type="button" class="setting-switch" role="switch" aria-labelledby="default-stop-point-label" aria-describedby="default-stop-point-help">
        <span class="setting-switch-track" aria-hidden="true"></span><span class="setting-switch-value" aria-hidden="true"></span>
      </button>
    </div>
    <p id="default-stop-point-help" class="setting-help" data-i18n="stopPointHelp"></p>
    <div class="stop-default-controls">
      <button id="default-stop-point-less" type="button" data-i18n-label="focusLess">−</button>
      <output id="default-stop-point-value" aria-live="polite"></output>
      <button id="default-stop-point-more" type="button" data-i18n-label="focusMore">+</button>
    </div>
    <div class="stop-default-presets" role="group" data-i18n-label="focusDurationPresets">
      <button type="button" data-stop-preset="25"></button>
      <button type="button" data-stop-preset="40"></button>
      <button type="button" data-stop-preset="60"></button>
      <button type="button" data-stop-preset="90"></button>
    </div>
    <p id="default-stop-point-error" class="setting-help setting-error" role="alert"></p>`;
  const get = id => root.querySelector(`#default-stop-point-${id}`);
  const presets = [...root.querySelectorAll('[data-stop-preset]')];
  let failed = false;
  function refresh() {
    translatePage(root);
    const { stopPointEnabled: enabled, stopPointMinutes: minutes } = stopPointDefaults(read());
    get('toggle').setAttribute('aria-checked', String(enabled));
    get('toggle').querySelector('.setting-switch-value').textContent = t(enabled ? 'enabled' : 'disabled');
    get('value').textContent = t('focusMinutes', { minutes });
    root.dataset.enabled = String(enabled);
    get('less').disabled = !enabled || minutes <= 5;
    get('more').disabled = !enabled || minutes >= 240;
    for (const button of presets) {
      button.textContent = t('focusMinutes', { minutes: button.dataset.stopPreset });
      button.disabled = !enabled;
      button.setAttribute('aria-pressed', String(minutes === Number(button.dataset.stopPreset)));
    }
    get('error').textContent = failed ? t('stopPointSaveError') : '';
  }
  function change(patch) {
    try { save({ ...stopPointDefaults(read()), ...patch }); failed = false; }
    catch { failed = true; }
    refresh();
  }
  function setMinutes(minutes) {
    if (!stopPointDefaults(read()).stopPointEnabled) return;
    change({ stopPointMinutes: Math.max(5, Math.min(240, minutes)) });
  }
  get('toggle').addEventListener('click', () => change({ stopPointEnabled: !stopPointDefaults(read()).stopPointEnabled }));
  get('less').addEventListener('click', () => setMinutes(stopPointDefaults(read()).stopPointMinutes - 5));
  get('more').addEventListener('click', () => setMinutes(stopPointDefaults(read()).stopPointMinutes + 5));
  presets.forEach(button => button.addEventListener('click', () => setMinutes(Number(button.dataset.stopPreset))));
  refresh();
  return { refresh };
}
