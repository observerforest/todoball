import { MAX_NOTES_LENGTH, parseProtocol } from './model.js';

/**
 * Preserve local drafts while shared conventions load, save or change elsewhere.
 * @param {{read: () => Promise<object>, save: (notes: string, revision: string|null, autoCollect: boolean) => Promise<object>}} repository Shared storage access.
 * @returns {object} Observable editor state with load, edit, save and conflict resolution actions.
 */
export function createProtocolEditor(repository) {
  let base = parseProtocol(null), draft = '', latest = null;
  let loaded = false, loading = false, saving = false, message = '', generation = 0;
  let attempt = null, writing = null;
  const listeners = new Set();
  const snapshot = () => ({ base: { ...base }, draft, latest: latest && { ...latest }, loaded, loading, saving,
    dirty: draft !== base.notes, message, valid: draft.length <= MAX_NOTES_LENGTH });
  const emit = () => listeners.forEach(listener => listener(snapshot()));
  function persist(notes, autoCollect, preserveDraft = false) {
    attempt = { notes, autoCollect, preserveDraft, revision: base.revision };
    writing = write(attempt);
    return writing;
  }
  async function write({ notes, autoCollect, preserveDraft, revision }) {
    generation++; saving = true; message = 'protocolSaving'; emit();
    try {
      base = await repository.save(notes, revision, autoCollect);
      attempt = null;
      if (!preserveDraft) draft = base.notes;
      message = draft !== base.notes ? 'protocolDirty' : preserveDraft ? 'protocolAutoCollectSaved' : 'protocolSaved';
      return true;
    } catch (error) {
      message = String(error).includes('protocol_conflict') ? 'protocolConflict' : 'protocolSaveFailed';
      if (message === 'protocolConflict') {
        try { latest = await repository.read(); } catch { message = 'protocolLoadFailed'; }
      }
      return false;
    } finally { saving = false; emit(); }
  }
  async function load() {
    if (saving) return false;
    const token = ++generation;
    loading = true; emit();
    try {
      const value = await repository.read();
      if (token !== generation) return false;
      if (loaded && draft !== base.notes && value.revision !== base.revision) {
        latest = value; message = 'protocolConflict';
      } else {
        if (!loaded || draft === base.notes) draft = value.notes;
        base = value; latest = null; message = draft === base.notes ? '' : 'protocolDirty';
      }
      loaded = true; return true;
    } catch { if (token === generation) message = 'protocolLoadFailed'; return false; }
    finally { if (token === generation) { loading = false; emit(); } }
  }
  return {
    snapshot, load,
    async drainForQuit() {
      if (!attempt) return;
      if (!latest) {
        if (!saving) writing = write(attempt);
        if (await writing) return;
      }
      // A lost acknowledgement can turn the same retry into a revision conflict.
      // Confirm identical contents; never write against a revision the user did not accept.
      if (latest && attempt && latest.notes === attempt.notes && latest.autoCollect === attempt.autoCollect) {
        base = latest; latest = null; attempt = null;
        message = draft === base.notes ? 'protocolSaved' : 'protocolDirty'; emit();
        return;
      }
      throw Error('unsaved_work');
    },
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    edit(notes) { if (!loaded || saving) return;
      if (attempt && !attempt.preserveDraft && notes !== attempt.notes) attempt = null;
      draft = notes; message = latest ? 'protocolConflict' : 'protocolDirty'; emit(); },
    async save() {
      if (!loaded || loading || saving || latest || draft === base.notes) return false;
      if (draft.length > MAX_NOTES_LENGTH) { message = 'protocolLimit'; emit(); return false; }
      return persist(draft, base.autoCollect ?? false);
    },
    async setAutoCollect(enabled) {
      if (!loaded || loading || saving || latest || typeof enabled !== 'boolean' || enabled === (base.autoCollect ?? false)) return false;
      if (base.notes.length > MAX_NOTES_LENGTH) { message = 'protocolLimit'; emit(); return false; }
      return persist(base.notes, enabled, true);
    },
    resolve(keepDraft) {
      if (!latest || saving) return;
      base = latest; latest = null; attempt = null;
      if (!keepDraft) draft = base.notes;
      message = draft === base.notes ? '' : 'protocolDirty'; emit();
    },
  };
}
