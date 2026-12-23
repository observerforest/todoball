// The stored mapping identifies which occurrences to check. A fresh read at
// the deadline must confirm that the exact alarm still lives in another list.
const key = ({ id, remindAt }) => JSON.stringify([id, remindAt]);

/**
 * Group simultaneous alarms in one read. A sleep gap runs only the still-due batch.
 * @param {{check:Function,changed:Function,now?:Function,schedule?:Function,cancel?:Function}} options Read-only native check and desktop queue refresh.
 * @returns {{track:Function,confirmed:Function}} Observe active Apple occurrences and inspect verified desktop exceptions.
 */
export function createMovedChecks({check,changed,now=Date.now,schedule=setTimeout,cancel=clearTimeout}) {
  const active = new Map();
  let running = false, timer, target;
  function arm() {
    if (running) return;
    let next = Infinity;
    for (const entry of active.values()) if (!entry.checked) next = Math.min(next, entry.at);
    if (next === target && next > now()) return;
    if (timer !== undefined) cancel(timer);
    timer = undefined;
    target = next;
    if (next === Infinity) return;
    if (next <= now()) { void wake(); return; }
    timer = schedule(wake, Math.min(2147483647, next - now()));
  }
  async function wake() {
    timer = target = undefined;
    if (running) return;
    const due = [...active.values()].filter(entry => !entry.checked && entry.at <= now());
    if (!due.length) { arm(); return; }
    running = true;
    for (const entry of due) entry.checked = true;
    try {
      const moved = await check();
      for (const entry of due) {
        if (moved.some(row => row.id === entry.id && row.at === entry.at)) entry.confirmed = true;
      }
    } catch { /* No current proof. Leave this occurrence with Apple. */ }
    finally { running = false; changed(); arm(); }
  }
  return {
    track(items) {
      const keys = new Set(items.map(key));
      for (const k of active.keys()) if (!keys.has(k)) active.delete(k);
      for (const item of items) {
        const k = key(item);
        if (!active.has(k)) active.set(k, {id:item.id,at:item.remindAt,checked:false,confirmed:false});
      }
      arm();
    },
    confirmed: item => active.get(key(item))?.confirmed === true,
  };
}
