import { t, translatePage } from '../i18n/index.js';
import { createNotificationSettings } from './controller.js';

/**
 * Show actual system permission and an explicit authorization/settings action.
 * @param {{root: HTMLElement, invoke: Function, preview: boolean}} options Settings row and desktop bridge.
 * @returns {{refresh: () => void, check: () => Promise<boolean>}} Translation refresh and read-only system query.
 */
export function createNotificationSetting({ root, invoke, preview }) {
  const notifications = createNotificationSettings({ invoke, preview });
  root.classList.add('notification-setting');
  root.innerHTML = `
    <div class="setting-copy">
      <p id="desktop-notifications-label" class="setting-title" data-i18n="notificationSetting"></p>
      <p id="desktop-notifications-status" class="setting-help" role="status" aria-live="polite"></p>
      <p id="desktop-notifications-error" class="setting-help setting-error" role="alert" hidden></p>
    </div>
    <button id="desktop-notifications-action" class="setting-language" type="button" aria-describedby="desktop-notifications-status desktop-notifications-error"></button>`;
  const status = root.querySelector('#desktop-notifications-status');
  const error = root.querySelector('#desktop-notifications-error');
  const action = root.querySelector('#desktop-notifications-action');
  function refresh() {
    translatePage(root);
    const state = notifications.snapshot();
    const statuses = { notDetermined: 'notificationNotDetermined', authorized: 'notificationAuthorized',
      denied: 'notificationDenied', unknown: 'notificationUnknown', unsupported: 'notificationUnsupported' };
    const message = state.preview ? 'notificationPreview' : state.busy ? 'notificationChecking'
      : state.authorization === 'authorized' && state.alerts === false ? 'notificationQuiet' : statuses[state.authorization];
    status.textContent = t(message);
    error.hidden = !state.error;
    error.textContent = state.error ? t(state.error) : '';
    action.textContent = t(state.preview || state.authorization === 'notDetermined' ? 'notificationEnable' : 'notificationOpenSettings');
    action.setAttribute('aria-label', `${t('notificationSetting')} · ${action.textContent}`);
    action.disabled = state.preview || state.busy || (!state.canOpenSettings && state.authorization !== 'notDetermined');
    root.setAttribute('aria-busy', String(state.busy));
  }
  action.addEventListener('click', () => { void notifications.activate(); });
  const check = () => notifications.refresh();
  const checkWhenVisible = () => {
    if (!document.hidden && !root.closest('[hidden]')) void check();
  };
  window.addEventListener('focus', checkWhenVisible);
  document.addEventListener('visibilitychange', checkWhenVisible);
  notifications.subscribe(refresh);
  return { refresh, check };
}
