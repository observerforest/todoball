import { emptyData } from '../core.js';
import { createTaskRepository } from '../storage/task-repository.js';
import { createQuickCapture } from './controller.js';

/**
 * Own one reusable input-only window, using the existing atomic task repository.
 * @param {{root:HTMLElement,invoke:Function,beforeOpen?:Function,beforeClose?:Function}} options Existing commands, session-only state messages and optional presentation callbacks.
 * @returns {{open:(generation:number)=>void,blur:()=>void,dismiss:()=>void,snapshot:()=>object}} Repeated requests retain drafts; a stale close never dismisses a newer request.
 */
export function createDetachedCapture({ root, invoke, beforeOpen = () => {}, beforeClose = async () => {} }) {
  let generation = null, active = false, closing = false, savedClose = false, data = emptyData(), reports = Promise.resolve();
  const repository = createTaskRepository({ invoke, getData: () => data, setData: value => { data = value; } });
  function publish(extra = {}) {
    if (generation === null) return Promise.resolve();
    const state = capture.snapshot();
    const report = { active, hasDraft: !!state.draft.trim(), pending: state.pending, saved: false, ...extra };
    const current = generation;
    reports = reports.catch(() => {}).then(() => invoke('finish_capture', { generation: current, report }));
    return reports;
  }
  async function close({ saved = false, restore = true } = {}) {
    if (saved) savedClose = true;
    if (!active || closing || capture.pending()) return;
    const current = generation;
    closing = true;
    try {
      await publish();
      await beforeClose();
      if (generation !== current) return;
      const state = capture.snapshot();
      const completedSave = (saved || savedClose) && !state.draft.trim();
      await invoke('finish_capture', { restore, generation: current, report: { active: false, hasDraft: !!state.draft.trim(), pending: false, saved: completedSave } });
      if (generation !== current) return;
      active = false; closing = false; savedClose = false;
    } catch (error) {
      if (generation === current) { closing = false; beforeOpen(); capture.focus(); }
      console.error('Could not finish quick capture', error);
    }
  }
  const capture = createQuickCapture({
    root, save: item => repository.add(item), ready: () => active && !closing,
    close: options => { void close(options); },
    changed: () => { void publish().catch(error => console.error('Could not report capture state', error)); },
  });
  return {
    open(next) {
      if (!Number.isInteger(next) || next <= 0 || generation !== null && next < generation) return;
      if (next === generation && (!active || closing)) return;
      generation = next; active = true; closing = false;
      beforeOpen(); capture.focus();
      // A save may have finished while this newer native offer was in flight.
      // Transfer only its close, never repeat the CAS or discard a newer draft.
      if (savedClose && !capture.snapshot().draft.trim()) { void close({ saved: true }); return; }
      savedClose = false;
      void publish().catch(error => console.error('Could not report capture state', error));
    },
    blur() { void close({ restore: false }); },
    dismiss() { void close(); },
    snapshot: capture.snapshot,
  };
}
