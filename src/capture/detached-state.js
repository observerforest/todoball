/**
 * Track the independent capture window for update safety and saved feedback.
 * @param {{onSaved?:()=>void}} options Called once per acknowledged saved capture.
 * @returns {{receive:(message:unknown)=>boolean,snapshot:()=>{draft:string,pending:boolean}}} Session-only state; numeric requests remain owned by the legacy shell.
 */
export function createDetachedCaptureState({ onSaved = () => {} }) {
  let generation = null, active = false, hasDraft = false, pending = false, savedGeneration = null;
  return {
    receive(message) {
      if (!message || message.surface !== 'detached' || !Number.isInteger(message.generation) || message.generation <= 0) return false;
      if (message.phase === 'open') {
        if (generation !== null && message.generation <= generation) return false;
        generation = message.generation; active = true; pending = true;
        return true;
      }
      if (message.generation !== generation) return false;
      if (message.phase === 'close') { active = false; pending = false; return true; }
      if (message.phase !== 'state' || typeof message.hasDraft !== 'boolean' || typeof message.pending !== 'boolean' || typeof message.active !== 'boolean') return false;
      active = message.active; hasDraft = message.hasDraft; pending = message.pending;
      if (message.saved === true && !active && !pending && !hasDraft && savedGeneration !== generation) {
        savedGeneration = generation; onSaved();
      }
      return true;
    },
    snapshot: () => ({ draft: hasDraft ? 'capture' : '', pending: pending || active }),
  };
}
