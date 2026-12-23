import { createSourcePanel } from './source-panel.js';
import { createPendingSync } from './pending-sync.js';

/**
 * Follow one selected Mac library. A watcher refresh can update the preview, but
 * only initial availability, recovery or an explicit sync may commit a batch.
 * @param {{root:HTMLElement,base:HTMLElement,invoke:Function,enabled:boolean,submit?:Function,serializePending?:Function,ready:Function,locked:Function,reload:Function,refresh:Function,recorded?:Function}} options Main-window controls.
 * @returns {object} Storage lifecycle handlers, explicit selection and shutdown barriers.
 */
export function createSourceController({root,base,invoke,enabled,ready,locked,reload,refresh,submit,serializePending,recorded = () => {}}) {
  let source = '', selecting = false, saveFailed = false, saving = null;
  let attempt = null;
  let sequence = 0, last = '', work = Promise.resolve(true), recoveryDue = true, recovery = 0, recovering = false;
  const panel = createSourcePanel({root,base,choose});
  const pending = createPendingSync({invoke,serializePending,changed:() => { render(); refresh(); },allowed:()=>ready() && !locked()});
  function render() { panel({source,selecting,saveFailed,pending:pending.snapshot()}); }
  async function choose(value) {
    if (selecting || source !== 'choose' || locked()) return;
    selecting = true;
    render();
    try { await invoke('choose_storage_source',{source:value}); source = 'chosen'; }
    catch { source = 'error'; }
    finally { selecting = false; render(); }
  }
  function observe(available, error) {
    if (!enabled || selecting || ['chosen','error'].includes(source)) return;
    const reason = error?.message ?? error;
    const next = available ? 'online' : reason === 'cloud_offline' ? 'offline' : 'blocked';
    if (last === next && next === 'online') return;
    if (next === 'offline') recoveryDue = true;
    const trigger = next === 'online' && recoveryDue;
    if (trigger) { recovery++; recovering = true; }
    last = next;
    const current = ++sequence;
    if (next !== 'offline') source = '';
    if (next === 'offline') source = 'offline';
    render(); refresh();
    work = work.catch(() => false).then(async () => {
      if (current !== sequence || locked()) return false;
      const status = await invoke('storage_source_status');
      if (current !== sequence || locked()) return false;
      source = next === 'offline' ? 'offline' : next === 'blocked' ? (status === 'choose' ? 'choose' : '') : status;
      if (source === 'offline') { last = 'offline'; recoveryDue = true; }
      render(); refresh();
      if (source === 'offline') {
        const ok = await pending.inspect();
        if (ok && pending.snapshot().items.length && !locked()) recorded();
        return ok;
      }
      if (trigger && ready() && ['icloud','custom'].includes(source)) {
        recoveryDue = false;
        return sync();
      }
      if (next === 'online' && source === 'local') recoveryDue = false;
      return true;
    }).catch(() => false).finally(() => {
      if (current === sequence && next === 'online' && recoveryDue && last === 'online') last = '';
      if (trigger) recovering = false;
    });
  }
  async function sync() {
    if (!enabled || !['icloud','custom'].includes(source) || !ready()) return true;
    const success = await pending.start();
    if (pending.snapshot().written && !locked()) await reload();
    return success;
  }
  function save(item, draft) {
    if (saving || (!ready() && source !== 'offline') || locked()) return Promise.resolve(false);
    saveFailed = false;
    if (draft === undefined || attempt?.draft !== draft) attempt = {item,draft};
    const request = submit ? submit(attempt.item) : invoke('save_pending_capture',{item:attempt.item});
    saving = request.then(() => {
      attempt = null;
      if (source === 'offline') void pending.inspect();
      return true;
    }, () => { saveFailed = true; return false; }).finally(() => { saving = null; render(); refresh(); });
    refresh();
    return saving;
  }
  return {
    render, observe, save,
    discardDraft() { if (!saving) { attempt = null; saveFailed = false; render(); } },
    saving: () => !!saving,
    offline: () => source === 'offline',
    busy: () => !!saving || selecting || (source !== 'offline' && pending.snapshot().busy),
    refreshPending() { if (source === 'offline') void pending.inspect(); },
    async manual(read) {
      const before = recovery, started = recovering;
      if (read && !await read()) return false;
      const result = await work;
      // A manual reload can itself be the transition back to an available file.
      if (started || before !== recovery) return result;
      return sync();
    },
    async settle() {
      if ((saving && !await saving) || saveFailed) throw Error('unsaved_work');
      await pending.settle();
    },
  };
}
