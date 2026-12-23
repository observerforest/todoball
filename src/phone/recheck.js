const retryable = new Set(['fetch_failed', 'fetch_timeout', 'pending_read_only']);

/**
 * Check an unconfirmed read at most twice, relative to the original sync.
 * @param {{read:Function,status:Function,now:Function,schedule:Function,cancel:Function}} options Read-only operation, active calendar and clock.
 * @returns {{begin:Function,stop:Function}} A new user or task event supersedes the old window.
 */
export function createRecheck({ read, status, now, schedule, cancel }) {
  let generation = 0, timer;
  function stop() {
    generation++;
    if (timer !== undefined) cancel(timer);
    timer = undefined;
  }
  function begin(started) {
    stop();
    const turn = generation, calendar = status().calendarId;
    const eligible = () => {
      const current = status();
      const waiting = current.error === 'duplicate_reminder' && current.pendingIds?.length > 0;
      return turn === generation && current.enabled && calendar && current.calendarId === calendar
        && current.authorization === 'authorized' && (retryable.has(current.error) || waiting) && now() >= started;
    };
    function arm(index) {
      if (!eligible() || index >= 2 || now() - started > 270000) return;
      const target = started + [30000,120000][index];
      timer = schedule(async () => {
        timer = undefined;
        // Reserve the full native fetch timeout and skip a second missed slot after sleep.
        const valid = () => eligible() && now() - started <= 270000;
        if (!valid()) return;
        if (!await read(valid, () => eligible() && now() - started <= 300000)) return;
        if (index === 0 && now() < started + 120000) arm(1);
      }, Math.max(0, target - now()));
    }
    arm(0);
  }
  return { begin, stop };
}
