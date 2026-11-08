const initial = () => ({ supported: null, authorization: 'notDetermined', enabled: false, calendars: [], sources: [], managedReminders: [], pendingIds: [], error: null });

function safeStatus(value) {
  if (!value || typeof value.supported !== 'boolean') throw new Error('unavailable');
  const array = key => Array.isArray(value[key]) ? value[key] : [];
  const authorization = ['authorized', 'notDetermined', 'denied', 'restricted', 'unsupported'].includes(value.authorization) ? value.authorization : 'unavailable';
  return {
    ...initial(), ...value, authorization, enabled: value.enabled === true,
    calendars: array('calendars').filter(item => typeof item?.id === 'string' && typeof item.title === 'string' && typeof item.sourceTitle === 'string'),
    sources: array('sources').filter(item => typeof item?.id === 'string' && typeof item.title === 'string'),
    managedReminders: array('managedReminders').filter(item => typeof item?.id === 'string' && Number.isFinite(item.at)),
    pendingIds: array('pendingIds').filter(id => typeof id === 'string'),
    error: typeof value.error === 'string' ? value.error : authorization === 'unavailable' ? 'unavailable' : null,
  };
}

/**
 * Serialize desktop mirror requests and coalesce changes while EventKit is busy.
 * @param {{invoke: Function, preview: boolean}} options Native command bridge and browser-preview flag.
 * @returns {object} Observable sync controls; initialize never requests permission.
 */
export function createPhoneSync({ invoke, preview }) {
  let state = { ...initial(), ...(preview ? { supported: false, preview: true } : {}), busy: false };
  let queue = Promise.resolve(), requested = false, draining = false, dataReady = false;
  let captureIssue = null;
  const listeners = new Set();
  const emit = () => listeners.forEach(listener => {
    try { listener(snapshot()); } catch (error) { console.error('Phone settings observer failed', error); }
  });
  const snapshot = () => ({ ...state, captureIssue });
  function execute(command, args) {
    const result = queue.then(async () => {
      state = { ...state, busy: true }; emit();
      try {
        const next = await invoke(command, args);
        state = { ...safeStatus(next), busy: false };
        return true;
      } catch (error) {
        state = { ...state, busy: false, managedReminders: [], error: typeof error === 'string' ? error : 'unavailable' };
        return false;
      } finally { emit(); }
    });
    queue = result.then(() => undefined, () => undefined);
    return result;
  }
  async function drain() {
    if (draining || preview) return;
    draining = true;
    try {
      while (requested && dataReady) {
        requested = false;
        await queue;
        if (!state.enabled || state.authorization !== 'authorized') break;
        await execute('apple_reminders_sync');
      }
    } finally { draining = false; }
  }
  const sync = () => { requested = true; return drain(); };
  async function enable(command, args) {
    const result = await execute(command, args);
    if (result && state.enabled) await sync();
    return result;
  }
  return {
    snapshot,
    setCaptureIssue(issue) { captureIssue = issue.failed || issue.invalid ? issue : null; emit(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    initialize: () => preview ? Promise.resolve(true) : execute('apple_reminders_status'),
    connect: () => preview ? Promise.resolve(false) : execute('apple_reminders_connect'),
    enable: calendarId => enable('apple_reminders_enable', { calendarId }),
    createList: sourceId => enable('apple_reminders_create_list', { sourceId }),
    pause: () => execute('apple_reminders_pause'),
    sync,
    setDataReady(ready) { dataReady = ready; if (ready && requested) void drain(); },
    /** @param {object} item Task with its current alarm time. @returns {boolean} Whether this exact alarm was mirrored successfully. */
    manages(item) {
      return state.authorization === 'authorized' &&
        state.managedReminders.some(entry => entry.id === item.id && entry.at === item.remindAt);
    },
  };
}
