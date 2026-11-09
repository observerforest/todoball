import { t, translatePage } from '../i18n/index.js';

const CHOICES = [
  ['light', 'themeLight'],
  ['dark', 'themeDark'],
  ['system', 'themeSystem'],
];

/**
 * Render three icon radio choices with native keyboard navigation and hover labels.
 * @param {{root: HTMLElement, theme: object}} options Settings row and shared appearance controller.
 * @returns {{refresh: () => void}} Translation refresh that preserves the selected mode.
 */
export function createThemeSetting({ root, theme }) {
  root.innerHTML = `
    <div class="setting-copy">
      <p id="theme-label" class="setting-title" data-i18n="themeSetting"></p>
      <p id="theme-current" class="setting-help"></p>
      <p id="theme-status" class="setting-help setting-error" role="status" hidden></p>
    </div>
    <div class="theme-options" role="radiogroup" aria-labelledby="theme-label">
      <label class="theme-choice" data-i18n-title="themeLight">
        <input type="radio" name="theme" value="light" data-i18n-label="themeLight" />
        <span class="theme-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg></span>
      </label>
      <label class="theme-choice" data-i18n-title="themeDark">
        <input type="radio" name="theme" value="dark" data-i18n-label="themeDark" />
        <span class="theme-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M20.5 13.2A8.7 8.7 0 0 1 10.8 3.5 8.7 8.7 0 1 0 20.5 13.2Z"/></svg></span>
      </label>
      <label class="theme-choice" data-i18n-title="themeSystem">
        <input type="radio" name="theme" value="system" data-i18n-label="themeSystem" />
        <span class="theme-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/></svg></span>
      </label>
    </div>`;
  const radios = [...root.querySelectorAll('input[name="theme"]')];
  const current = root.querySelector('#theme-current');
  const status = root.querySelector('#theme-status');
  function refresh() {
    translatePage(root);
    const state = theme.snapshot();
    radios.forEach(radio => { radio.checked = radio.value === state.mode; });
    current.textContent = t(CHOICES.find(([value]) => value === state.mode)[1]);
    status.hidden = !state.message;
    status.textContent = state.message ? t(state.message) : '';
  }
  radios.forEach(radio => radio.addEventListener('change', () => { if (radio.checked) theme.setMode(radio.value); }));
  theme.subscribe(refresh);
  return { refresh };
}
