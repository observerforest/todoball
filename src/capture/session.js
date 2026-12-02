import { parse, newItem } from '../core.js';

/**
 * Keep one in-memory capture draft until an acknowledged save, with a stable retry identity.
 * @param {{save: (item: object) => Promise<void>, ready: () => boolean, changed?: () => void, saved?: () => void}} options Storage boundary and view callbacks; no preference or draft is persisted here.
 * @returns {{snapshot: () => object, edit: (text: string) => void, submit: () => Promise<boolean>, drainForQuit: () => Promise<void>}} Concurrent submits and empty drafts are ignored. Failed text stays available after closing the input bar.
 */
export function createCaptureSession({ save, ready, changed = () => {}, saved = () => {} }) {
  let draft = '', pending = false, error = '', attempt = null, writing = null;
  async function saveAttempt() {
    pending = true; error = ''; changed();
    try { await save(attempt.item); }
    catch { pending = false; error = 'saveFailed'; changed(); return false; }
    pending = false; draft = ''; attempt = null; changed(); saved(); return true;
  }
  return {
    snapshot: () => ({ draft, pending, error }),
    hasSubmitted: () => !!attempt && attempt.draft === draft,
    edit(text) {
      if (pending) return;
      if (draft !== text) attempt = null;
      draft = text; error = ''; changed();
    },
    async submit() {
      if (pending) return false;
      if (!ready()) { error = 'unavailable'; changed(); return false; }
      const parsed = parse(draft);
      if (!parsed.text.trim()) return false;
      if (!attempt || attempt.draft !== draft) attempt = { draft, item: newItem(parsed) };
      writing = saveAttempt();
      return writing;
    },
    async drainForQuit() {
      if (!attempt || attempt.draft !== draft) return;
      if (!pending) writing = saveAttempt();
      if (!await writing) throw Error('unsaved_work');
    },
  };
}

/**
 * Distinguish an explicit Enter/Escape from an IME candidate confirmation, including WebKit's keyCode 229.
 * @param {KeyboardEvent|object} event Keyboard event.
 * @param {{composing: boolean, lastCompositionEnd: number, now: number}} state Composition timing; the brief guard covers engines ending composition before keydown.
 * @returns {boolean} True when the key belongs to composition and must not submit or close the bar.
 */
export function isCompositionKey(event, { composing, lastCompositionEnd, now }) {
  return composing || event.isComposing || event.keyCode === 229 || now - lastCompositionEnd < 60;
}
