import { t } from '../i18n/index.js';

/**
 * Show an in-app message on the next expanded panel, without focus or notifications.
 * @param {HTMLElement} host Main workspace, behind settings and independent of the collapsed ball.
 * @returns {Function} Refresh the text and remember dismissal for this session.
 */
export function createShortcutNotice(host) {
  const banner = document.createElement('aside');
  const text = document.createElement('p');
  const close = document.createElement('button');
  banner.className = 'phone-update-notice';
  banner.hidden = true;
  banner.setAttribute('role', 'status');
  close.type = 'button';
  close.textContent = '×';
  banner.append(text, close);
  host.prepend(banner);
  const announced = new Set();
  let message;
  close.addEventListener('click', () => { message = null; banner.hidden = true; });
  return (language, phase) => {
    if (phase === 'updated' && !announced.has(language)) {
      announced.add(language);
      message = 'phoneUpdated';
    }
    text.textContent = message ? t(message) : '';
    close.setAttribute('aria-label', t('phoneDismissUpdate'));
    banner.hidden = !message;
  };
}
