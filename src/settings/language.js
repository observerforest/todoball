import { getLanguage, setLanguage, translatePage } from '../i18n/index.js';

/**
 * Present both languages as explicit, keyboard-accessible choices.
 * @param {{root: HTMLElement}} options Host for the existing local language preference.
 * @returns {{refresh: () => void}} Updates labels and selection without recreating controls.
 */
export function createLanguageSetting({ root }) {
  root.innerHTML = `
    <p id="language-label" class="setting-title" data-i18n="languageSetting"></p>
    <div class="language-options" role="radiogroup" aria-labelledby="language-label">
      <label class="language-choice"><input type="radio" name="language" value="zh" aria-label="中文" /><span lang="zh-CN">中文</span></label>
      <label class="language-choice"><input type="radio" name="language" value="en" aria-label="English" /><span lang="en">English</span></label>
    </div>`;
  const radios = [...root.querySelectorAll('input')];
  function refresh() {
    translatePage(root);
    radios.forEach(radio => { radio.checked = radio.value === getLanguage(); });
  }
  radios.forEach(radio => radio.addEventListener('change', () => {
    if (radio.checked) { setLanguage(radio.value); refresh(); }
  }));
  refresh();
  return { refresh };
}
