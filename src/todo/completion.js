/**
 * Show a short completion transition before committing a task's status.
 * @param {{find:Function, patch:Function, render:Function, onError?:Function, delay?:()=>number, schedule?:Function}} options Task access and isolated scheduling/persistence callbacks.
 * @returns {{active:Set<string>, complete:Function}} In-flight task IDs and an idempotent completion action.
 */
export function createCompletion({ find, patch, render, onError = console.error, delay = () => 400, schedule = setTimeout }) {
  const active = new Set();
  return { active, complete(id) {
    const item = find(id);
    if (!item || item.deleted || !['todo', 'pending'].includes(item.status) || active.has(id)) return;
    const status = item.status; active.add(id); render();
    schedule(async () => {
      try { await patch(id, { status, deleted: false }, { status: 'done' }); }
      catch (error) { onError(error); }
      finally { active.delete(id); render(); }
    }, delay());
  } };
}
