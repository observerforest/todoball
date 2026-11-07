import { messages } from './messages.js';

const KEY = 'floattodo.language.v1';
let language = 'zh';
try { if (globalThis.localStorage?.getItem(KEY) === 'en') language = 'en'; } catch {}
const listeners = new Set();

/** @returns {'zh'|'en'} Current local interface language. */
export function getLanguage() { return language; }

/**
 * Translate interface text without touching user-authored content.
 * @param {string} key Message key.
 * @param {object} values Named replacements, inserted as plain text by callers.
 * @returns {string} Localized text.
 */
export function t(key, values = {}) {
  return (messages[language][key] ?? key).replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match));
}

/**
 * Change and remember the interface language without reloading the page.
 * @param {'zh'|'en'} next Requested language; unknown values fall back to Chinese.
 * @returns {void} Notifies subscribers after updating the locale.
 */
export function setLanguage(next) {
  language = next === 'en' ? 'en' : 'zh';
  try { globalThis.localStorage?.setItem(KEY, language); } catch {}
  listeners.forEach(listener => listener());
}

/**
 * Subscribe to explicit language switches.
 * @param {() => void} listener Refresh callback.
 * @returns {() => void} Unsubscribe callback.
 */
export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Translate marked leaf labels and attributes, preserving input values and child controls.
 * @param {Document|HTMLElement} root Subtree containing data-i18n markers.
 * @returns {void} Updates only interface labels.
 */
export function translatePage(root = document) {
  for (const [marker, attribute] of [['i18n', null], ['i18nTitle', 'title'], ['i18nLabel', 'aria-label'], ['i18nPlaceholder', 'placeholder']]) {
    const selector = marker.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    root.querySelectorAll(`[data-${selector}]`).forEach(element => {
      const value = t(element.dataset[marker]);
      if (attribute) element.setAttribute(attribute, value);
      else element.textContent = value;
    });
  }
}
