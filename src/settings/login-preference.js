const states = new Set(['disabled', 'enabled', 'move', 'system_disabled', 'conflict', 'unavailable']);

/**
 * Observe committed task identities and offer login once, after a user can actually see it.
 * @param {{invoke:Function,asked:Function,remember:Function,schedule?:Function,cancel?:Function}} options Native bridge, per-device marker and clock.
 * @returns {object} OS status, settings actions and the single-use prompt lifecycle.
 */
export function createLoginPreference({ invoke, asked, remember, schedule = setTimeout, cancel = clearTimeout }) {
  let status = 'unavailable', busy = false, offer = false, failed = false, shown = false, timer, seen, pending;
  const listeners = new Set();
  const snapshot = () => ({ status, busy, offer, failed });
  const publish = () => { for (const refresh of listeners) refresh(); };
  function mark() {
    if (asked()) return true;
    try { remember(); return true; } catch { return false; }
  }
  function dismiss() {
    if (timer !== undefined) cancel(timer);
    offer = false; failed = false;
    publish();
  }
  function run(enabled) {
    if (busy) return pending;
    busy = true;
    pending = Promise.resolve().then(() => enabled === undefined
      ? invoke('launch_at_login_status')
      : invoke('set_launch_at_login', { enabled }))
      .then(value => { status = states.has(value) ? value : 'unavailable'; }, () => { status = 'unavailable'; })
      .finally(() => {
        busy = false;
        if (status !== 'disabled') offer = false;
        publish();
      });
    publish();
    return pending;
  }
  const check = () => run();
  async function recorded() {
    if (asked() || shown || offer) return;
    await check();
    if (!asked() && !shown && status === 'disabled') { offer = true; publish(); }
  }
  return {
    snapshot, check, recorded,
    subscribe(refresh) { listeners.add(refresh); refresh(); return () => listeners.delete(refresh); },
    toggle() {
      if (busy || !['enabled', 'disabled'].includes(status)) return;
      mark();
      dismiss();
      return run(status !== 'enabled');
    },
    async observe(items) {
      if (asked() || shown || offer) return;
      const added = seen && items.some(item => !item.deleted && item.id && !seen.has(item.id));
      seen = new Set(items.map(item => item.id));
      if (added) await recorded();
    },
    shown() {
      if (shown || !offer) return;
      shown = true;
      if (!mark()) { dismiss(); return; }
      timer = schedule(dismiss, 8000);
    },
    respond(accept) {
      if (!shown || !offer || busy) return;
      if (!accept || status !== 'disabled') { dismiss(); return; }
      cancel(timer);
      return run(true).then(() => {
        if (status === 'enabled') { dismiss(); return; }
        offer = false; failed = true;
        timer = schedule(dismiss, 8000);
        publish();
      });
    },
  };
}
