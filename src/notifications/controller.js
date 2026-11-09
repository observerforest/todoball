const AUTHORIZATIONS = new Set(['notDetermined', 'authorized', 'denied', 'unknown', 'unsupported']);

function readStatus(value) {
  if (!value || !AUTHORIZATIONS.has(value.authorization) ||
      typeof value.canOpenSettings !== 'boolean' ||
      !['macos', 'windows', 'other'].includes(value.platform)) throw new Error('invalid_notification_status');
  return {
    authorization: value.authorization,
    alerts: typeof value.alerts === 'boolean' ? value.alerts : null,
    sound: typeof value.sound === 'boolean' ? value.sound : null,
    canOpenSettings: value.canOpenSettings,
    platform: value.platform,
  };
}

/**
 * Read system notification settings without requesting access until an explicit action.
 * @param {{invoke: Function, preview: boolean}} options Native bridge and browser-only preview mode.
 * @returns {object} Observable permission state, read-only refresh and user-triggered action.
 */
export function createNotificationSettings({ invoke, preview }) {
  let state = { authorization: 'unknown', alerts: null, sound: null, platform: 'other',
    canOpenSettings: !preview, preview, busy: false, error: '' };
  const listeners = new Set();
  const snapshot = () => ({ ...state });
  const emit = () => listeners.forEach(listener => listener(snapshot()));
  async function run(command, updateStatus) {
    if (preview || state.busy) return false;
    state = { ...state, busy: true, error: '' }; emit();
    try {
      const result = await invoke(command);
      if (updateStatus) state = { ...state, ...readStatus(result) };
      return true;
    } catch {
      state = { ...state,
        ...(updateStatus ? { authorization: 'unknown', alerts: null, sound: null } : {}),
        error: command === 'open_desktop_notification_settings' ? 'notificationOpenError'
          : command === 'request_desktop_notification_permission' ? 'notificationRequestError' : 'notificationReadError',
      };
      return false;
    } finally { state = { ...state, busy: false }; emit(); }
  }
  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    refresh: () => run('desktop_notification_status', true),
    /** @returns {Promise<boolean>} Requests permission only if undecided; otherwise opens system settings. */
    activate() {
      if (state.authorization === 'notDetermined') return run('request_desktop_notification_permission', true);
      if (state.canOpenSettings) return run('open_desktop_notification_settings', false);
      return Promise.resolve(false);
    },
  };
}
