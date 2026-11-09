import { t } from '../i18n/index.js';

/**
 * Bind the minimize action and show a short, non-blocking failure message.
 * @param {{button: HTMLButtonElement, card: HTMLElement, minimize: () => void}} options Menu action, visible card and serialized shell request.
 * @returns {{clear: () => void, fail: () => void}} Feedback controls; errors never replace page contents.
 */
export function createMinimizeControls({ button, card, minimize }) {
  const message = document.createElement('p');
  message.id = 'minimize-error'; message.className = 'minimize-error';
  message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
  message.dataset.i18n = 'minimizeFailed'; message.hidden = true;
  card.append(message);
  let timeout;
  function clear() { clearTimeout(timeout); message.hidden = true; }
  button.addEventListener('click', minimize);
  return {
    clear,
    fail() {
      clear(); message.textContent = t('minimizeFailed'); message.hidden = false;
      timeout = setTimeout(clear, 5000);
      timeout?.unref?.();
    },
  };
}
