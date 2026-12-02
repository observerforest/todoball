/**
 * Show a short completion transition before committing a task's status.
 * @param {{find:Function, patch:Function, render:Function, onError?:Function, delay?:()=>number, schedule?:Function, cancel?:Function}} options Task access and isolated scheduling/persistence callbacks.
 * @returns {{active:Set<string>, complete:Function, cancelAll:Function}} In-flight task IDs and an idempotent completion action.
 */
export function createCompletion({ find, patch, render, onError = console.error, delay = () => 400, schedule = setTimeout, cancel = clearTimeout }) {
  const active = new Set();
  const timers = new Map();
  return { active, cancelAll() {
    for (const timer of timers.values()) cancel(timer);
    timers.clear(); active.clear();
  }, complete(id) {
    const item = find(id);
    if (!item || item.deleted || !['todo', 'pending'].includes(item.status) || active.has(id)) return;
    const status = item.status; active.add(id); render();
    timers.set(id, schedule(async () => {
      timers.delete(id);
      try { await patch(id, { status, deleted: false }, { status: 'done' }); }
      catch (error) { onError(error); }
      finally { active.delete(id); render(); }
    }, delay()));
  } };
}
