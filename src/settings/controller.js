import { getLanguage, setLanguage, t, translatePage } from '../i18n/index.js';
import { createShortcutRecorder } from '../shortcut/recorder.js';
import { createHelp } from '../help/controller.js';
import { createWindowLayerSetting } from './window-layer.js';
import { createThemeSetting } from '../theme/setting.js';
import { createNotificationSetting } from '../notifications/setting.js';

/**
 * Build the preferences page and keep controls in sync with local preferences.
 * @param {{root: HTMLElement, isHoverEnabled: () => boolean, onHoverChange: (enabled: boolean) => void, getOpacity: () => number, onOpacityChange: (opacity: number) => void, shortcuts: object, preview: boolean, phoneSync: object, invoke: Function, windowLayer: object, theme: object}} options Settings host, native phone/window integration and local preferences; opacity uses percentages from 10 to 80.
 * @returns {{focus: () => void, refresh: () => void, initialize: () => void}} Focus, translation, read-only notification checks and non-blocking phone setup.
 */
export function createSettings({ root, isHoverEnabled, onHoverChange, getOpacity, onOpacityChange, shortcuts, preview, phoneSync, invoke, windowLayer, theme }) {
  root.innerHTML = `
    <div id="help-settings" class="setting-row setting-help-links"></div>
    <div id="theme-setting" class="setting-row"></div>
    <div id="notification-setting" class="setting-row"></div>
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
    <div class="setting-row">
      <div class="setting-copy">
        <p class="setting-title" data-i18n="languageSetting"></p>
        <p class="setting-help" data-i18n="languageHelp"></p>
      </div>
      <button id="language" type="button" class="setting-language" data-i18n-title="languageTitle" data-i18n-label="languageTitle"></button>
    </div>
    <div class="setting-row setting-opacity">
      <div class="setting-opacity-heading">
        <label for="opacity" class="setting-title" data-i18n="opacity"></label>
        <output id="opacity-val" for="opacity"></output>
      </div>
      <input id="opacity" type="range" min="10" max="80" step="5" />
    </div>
    <div id="shortcut-settings" class="setting-row setting-shortcut"></div>
    <p class="settings-note" data-i18n="settingsNote"></p>
  `;
  const hover = root.querySelector('#hover-expand');
  const language = root.querySelector('#language');
  const opacity = root.querySelector('#opacity');
  const opacityValue = root.querySelector('#opacity-val');
  const recorder = createShortcutRecorder({ root: root.querySelector('#shortcut-settings'), shortcuts, preview });
  const layerSetting = createWindowLayerSetting({ root: root.querySelector('#window-layer-setting'), layer: windowLayer, preview });
  const themeSetting = createThemeSetting({ root: root.querySelector('#theme-setting'), theme });
  const notificationSetting = createNotificationSetting({ root: root.querySelector('#notification-setting'), invoke, preview });
  const help = createHelp({ root: root.querySelector('#help-settings'), preview, invoke, phoneSync });
  function refreshOpacity() {
    opacity.value = getOpacity();
    opacityValue.textContent = `${opacity.value}%`;
    opacity.setAttribute('aria-valuetext', opacityValue.textContent);
  }
  function refresh() {
    translatePage(root);
    hover.setAttribute('aria-checked', String(isHoverEnabled()));
    hover.querySelector('.setting-switch-value').textContent = t(isHoverEnabled() ? 'enabled' : 'disabled');
    language.textContent = getLanguage() === 'zh' ? '中文' : 'English';
    refreshOpacity();
    recorder.refresh();
    help.refresh();
    layerSetting.refresh();
    themeSetting.refresh();
    notificationSetting.refresh();
  }
  hover.addEventListener('click', () => {
    onHoverChange(!isHoverEnabled());
    refresh();
  });
  language.addEventListener('click', () => setLanguage(getLanguage() === 'zh' ? 'en' : 'zh'));
  opacity.addEventListener('input', () => {
    onOpacityChange(Number(opacity.value));
    refreshOpacity();
  });
  refresh();
  return {
    focus() { hover.focus(); void notificationSetting.check(); },
    refresh,
    initialize() { help.initialize(); void notificationSetting.check(); },
  };
}
