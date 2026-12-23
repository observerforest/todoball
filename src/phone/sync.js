import { createRecheck } from './recheck.js';
const initial = () => ({ supported: null, authorization: 'notDetermined', enabled: false, calendars: [], sources: [], managedReminders: [], movedReminders: [], pendingIds: [], error: null });

function safeStatus(value) {
  if (!value || typeof value.supported !== 'boolean') throw new Error('unavailable');
  const array = key => Array.isArray(value[key]) ? value[key] : [];
  const authorization = ['authorized', 'notDetermined', 'denied', 'restricted', 'unsupported'].includes(value.authorization) ? value.authorization : 'unavailable';
  return {
    ...initial(), ...value, authorization, enabled: value.enabled === true,
    calendars: array('calendars').filter(item => typeof item?.id === 'string' && typeof item.title === 'string' && typeof item.sourceTitle === 'string'),
    sources: array('sources').filter(item => typeof item?.id === 'string' && typeof item.title === 'string'),
    managedReminders: array('managedReminders').filter(item => typeof item?.id === 'string' && Number.isFinite(item.at)),
    movedReminders: array('movedReminders').filter(item => typeof item?.id === 'string' && Number.isFinite(item.at)),
    pendingIds: array('pendingIds').filter(id => typeof id === 'string'),
    error: typeof value.error === 'string' ? value.error : authorization === 'unavailable' ? 'unavailable' : null,
  };
}

/**
 * Serialize desktop mirror requests and coalesce changes while EventKit is busy.
 * @param {{invoke: Function, preview: boolean, now?:Function, schedule?:Function, cancel?:Function}} options Native command bridge and browser-preview flag.
 * @returns {object} Observable sync controls; initialize never requests permission.
 */
export function createPhoneSync({ invoke, preview, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
  let state = { ...initial(), ...(preview ? { supported: false, preview: true } : {}), busy: false };
  let queue = Promise.resolve(), requested = false, draining = false, dataReady = false;
  let captureIssue = null, generation = 0, known = preview, initialized = preview;
  let finishSync = Promise.resolve();
  const listeners = new Set();
  const emit = () => listeners.forEach(listener => {
    try { listener(snapshot()); } catch (error) { console.error('Phone settings observer failed', error); }
  });
  const snapshot = () => ({ ...state, captureIssue });
  const recheck = createRecheck({
    now, schedule, cancel, status: () => state,
    read: (valid, accept) => execute('apple_reminders_sync', {retry:true}, valid, accept),
  });
  function invalidate() { generation++; recheck.stop(); }
  function execute(command, args, valid = () => true, accept = () => true) {
    const result = queue.then(async () => {
      if (!valid()) return false;
      state = { ...state, busy: true }; emit();
      try {
        const next = await invoke(command, args);
        if (!accept()) { state = { ...state, busy: false }; return false; }
        const value = safeStatus(next);
        if (value.authorization === 'unavailable' && !value.managedReminders.length) value.managedReminders = state.managedReminders;
        state = { ...value, busy: false };
        if (command === 'apple_reminders_status') known = value.authorization !== 'unavailable';
        return true;
      } catch (error) {
        state = { ...state, busy: false, movedReminders: [], error: typeof error === 'string' ? error : 'unavailable' };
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
        if (dataReady && !known) await execute('apple_reminders_status');
        if (!dataReady || !known || !state.enabled || state.authorization !== 'authorized') break;
        const started = now(), turn = generation;
        const ok = await execute('apple_reminders_sync', {retry:false}, () => dataReady && turn === generation);
        if (ok && turn === generation && dataReady) recheck.begin(started);
      }
    } finally {
      draining = false;
      initialized = dataReady && known;
      emit();
    }
  }
  function startDrain() {
    if (!draining) finishSync = drain();
    return finishSync;
  }
  function sync() { invalidate(); requested = true; return startDrain(); }
  function enable(command, args) {
    invalidate();
    // Only ordinary task syncs may schedule an observation window.
    return execute(command, args);
  }
  return {
    snapshot,
    setCaptureIssue(issue) { captureIssue = issue.failed || issue.invalid ? issue : null; emit(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    initialize: () => preview ? Promise.resolve(true) : execute('apple_reminders_status'),
    connect: () => preview ? Promise.resolve(false) : execute('apple_reminders_connect'),
    enable: calendarId => enable('apple_reminders_enable', { calendarId }),
    createList: sourceId => enable('apple_reminders_create_list', { sourceId }),
    pause() { invalidate(); requested = false; return execute('apple_reminders_pause'); },
    async checkMoved() {
      // Startup renders and kicks off its first sync in the same turn.
      // Join it before capturing the generation of this due-time read.
      await Promise.resolve();
      await finishSync;
      const turn = generation, calendar = state.calendarId, started = now();
      const valid = () => !preview && dataReady && turn === generation && state.enabled
        && calendar && state.calendarId === calendar && state.authorization === 'authorized'
        && now() - started <= 30000;
      if (!valid()) return [];
      const ok = await execute('apple_reminders_sync', { retry:true }, valid, valid);
      if (!ok || !valid()) return [];
      // The native pass isolates duplicate markers by task and returns only
      // independent, verified moves. Keep displaying the duplicate warning.
      if (state.error === 'duplicate_reminder') {
        const managed = new Map(state.managedReminders.map(entry => [entry.id, entry.at]));
        return state.movedReminders.filter(move => managed.get(move.id) === move.at);
      }
      if (state.error && state.error !== 'pending_read_only') return [];
      return state.movedReminders;
    },
    sync,
    canSchedule: () => initialized,
    setDataReady(ready) {
      dataReady = ready;
      if (!ready) { invalidate(); initialized = known = preview; }
      if (ready && requested) void startDrain();
    },
    /** @param {object} item Task with its current alarm time. @returns {boolean} Whether this exact alarm was mirrored successfully. */
    manages(item) {
      return state.managedReminders.some(entry => entry.id === item.id && entry.at === item.remindAt);
    },
  };
}
