import { createLoginSetting } from './login-setting.js';
import { t, translatePage } from '../i18n/index.js';
import { createShortcutRecorder } from '../shortcut/recorder.js';
import { createHelp } from '../help/controller.js';
import { createWindowLayerSetting } from './window-layer.js';
import { createThemeSetting } from '../theme/setting.js';
import { createNotificationSetting } from '../notifications/setting.js';
import { createLanguageSetting } from './language.js';
import { createAbout } from '../about/controller.js';
import { createStopPointSetting } from './stop-point.js';

/**
 * Build the preferences page and keep controls in sync with local preferences.
 * @param {{root: HTMLElement, login: object, isHoverEnabled: () => boolean, onHoverChange: (enabled: boolean) => void, getOpacity: () => number, onOpacityChange: (opacity: number) => void, shortcuts: object, captureShortcuts?: object, preview: boolean, phoneSync: object, invoke: Function, windowLayer: object, theme: object, stopPoint: {read:()=>object,save:(value:object)=>void}, updater?: object}} options Settings host, native phone/window integration and local preferences; opacity uses percentages from 10 to 80; stop defaults apply only to future runs.
 * @returns {{focus: () => void, refresh: () => void, initialize: () => void}} Focus, translation, read-only notification checks and non-blocking phone setup.
 */
export function createSettings({ root, login, isHoverEnabled, onHoverChange, getOpacity, onOpacityChange, shortcuts, captureShortcuts, preview, phoneSync, invoke, windowLayer, theme, stopPoint, updater }) {
  root.innerHTML = `
    <div class="preference-group">
      <div id="theme-setting" class="setting-row"></div>
      <div id="language-setting" class="setting-row"></div>
    </div>
    <div class="preference-group"><div id="notification-setting" class="setting-row"></div></div>
    <div class="preference-group">
    <div id="login-setting" class="setting-row"></div>
    <div id="window-layer-setting" class="setting-row"></div>
    <div class="setting-row">
      <div class="setting-copy">
        <p id="hover-expand-label" class="setting-title" data-i18n="hoverExpand"></p>
        <p id="hover-expand-help" class="setting-help" data-i18n="hoverExpandHelp"></p>
      </div>
      <button id="hover-expand" type="button" class="setting-switch" role="switch" aria-labelledby="hover-expand-label" aria-describedby="hover-expand-help" aria-checked="false">
        <span class="setting-switch-track" aria-hidden="true"></span>
        <span class="setting-switch-value" aria-hidden="true"></span>
      </button>
    </div>
    </div>
    <div class="preference-group">
    <div class="setting-row setting-opacity">
      <div class="setting-opacity-heading">
        <label for="opacity" class="setting-title" data-i18n="opacity"></label>
        <output id="opacity-val" for="opacity"></output>
      </div>
      <input id="opacity" type="range" min="10" max="80" step="5" />
    </div>
    <div id="shortcut-settings" class="setting-row setting-shortcut"></div>
    <div id="capture-shortcut-settings" class="setting-row setting-shortcut"></div>
    </div>
    <div id="stop-point-setting" class="preference-group"></div>
    <div id="help-settings" class="preference-group setting-help-links"></div>
    <div id="about-settings" class="preference-group"></div>
    <p class="settings-note" data-i18n="settingsNote"></p>
  `;
  const hover = root.querySelector('#hover-expand');
  const languageSetting = createLanguageSetting({ root: root.querySelector('#language-setting') });
  const opacity = root.querySelector('#opacity');
  const opacityValue = root.querySelector('#opacity-val');
  const recorder = createShortcutRecorder({ root: root.querySelector('#shortcut-settings'), shortcuts, preview });
  const captureRoot = root.querySelector('#capture-shortcut-settings');
  const captureRecorder = captureShortcuts ? createShortcutRecorder({ root: captureRoot, shortcuts: captureShortcuts, preview, kind: 'capture' }) : null;
  if (!captureRecorder) captureRoot.remove();
  const loginSetting = createLoginSetting({ root: root.querySelector('#login-setting'), login, preview });
  const layerSetting = createWindowLayerSetting({ root: root.querySelector('#window-layer-setting'), layer: windowLayer, preview });
  const themeSetting = createThemeSetting({ root: root.querySelector('#theme-setting'), theme });
  const notificationSetting = createNotificationSetting({ root: root.querySelector('#notification-setting'), invoke, preview });
  const help = createHelp({ root: root.querySelector('#help-settings'), preview, invoke, phoneSync });
  const about = createAbout({ root: root.querySelector('#about-settings'), updater });
  const stopSetting = createStopPointSetting({ root: root.querySelector('#stop-point-setting'), ...stopPoint });
  function refreshOpacity() {
    opacity.value = getOpacity();
    opacityValue.textContent = `${opacity.value}%`;
    opacity.setAttribute('aria-valuetext', opacityValue.textContent);
  }
  function refresh() {
    translatePage(root);
    hover.setAttribute('aria-checked', String(isHoverEnabled()));
    hover.querySelector('.setting-switch-value').textContent = t(isHoverEnabled() ? 'enabled' : 'disabled');
    languageSetting.refresh();
    refreshOpacity();
    recorder.refresh();
    captureRecorder?.refresh();
    help.refresh();
    loginSetting.refresh();
    layerSetting.refresh();
    themeSetting.refresh();
    notificationSetting.refresh();
    about.refresh();
    stopSetting.refresh();
  }
  hover.addEventListener('click', () => {
    onHoverChange(!isHoverEnabled());
    refresh();
  });
  opacity.addEventListener('input', () => {
    onOpacityChange(Number(opacity.value));
    refreshOpacity();
  });
  refresh();
  return {
    focus() {
      loginSetting.check();
      if (about.focusReader()) return;
      root.querySelector('#theme-setting input:checked')?.focus({ preventScroll: true });
      root.scrollTop = 0;
      void notificationSetting.check();
    },
    refresh,
    initialize() { help.initialize(); void notificationSetting.check(); },
  };
}
