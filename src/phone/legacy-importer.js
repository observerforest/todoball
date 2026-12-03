import { prepareInbox } from './inbox.js';

/**
 * Import the legacy line-based inbox, joining existing work and retaining unsaved lines.
 * @param {{invoke: Function, items: Function, append: Function, persist: Function, changed: Function, report?: Function}} options Storage and task-model hooks. Call only when task data is ready.
 * @returns {{request: () => Promise<boolean>, pending: () => boolean, importedCount: () => number}} True only after all available lines were saved and consumed; retries remain caller-controlled.
 */
export function createLegacyImporter({ invoke, items, append, persist, changed, report = console.error }) {
  let running = null, imported = 0, pending = null;
  // A cloud snapshot may temporarily omit an earlier line. Release its identity
  // only after the acknowledgement which actually removes that occurrence.
  const outstanding = new Map();
  const awaitingSave = new Set();
  async function drain() {
    let previous = '', invalid = false;
    for (let pass = 0; pass < 5; pass++) {
      const content = await invoke('read_text', { name: 'inbox.txt' });
      if (!content?.trim()) return !pending && !outstanding.size && !invalid;
      if (content === previous) return false;
      previous = content;
      if (pending?.content !== content) {
        const batch = prepareInbox(content, items(), Date.now(), outstanding);
        if (!batch.processed) return !invalid && batch.invalid === 0;
        for (const [line, records] of batch.plain) {
          if (records.length > (outstanding.get(line)?.length ?? 0)) outstanding.set(line, records);
        }
        pending = { content, batch, saved: false };
      }
      const { batch } = pending;
      invalid ||= batch.invalid > 0;
      if (!pending.saved) {
        // A failed task write may already have put these same IDs in the live list.
        const known = new Set(items().map(item => item.id));
        const additions = batch.items.filter(item => !known.has(item.id));
        append(additions);
        for (const item of additions) awaitingSave.add(item.id);
        await persist();
        // The shared save includes tasks staged before an earlier disk failure.
        for (const item of items()) {
          if (awaitingSave.delete(item.id)) imported++;
        }
        awaitingSave.clear();
        pending.saved = true;
        for (const records of batch.plain.values()) {
          for (const record of records) record.saved = true;
        }
      }
      await invoke('consume_inbox', { expected: content, processed: batch.processed });
      for (const [line, records] of batch.plain) {
        const remaining = outstanding.get(line).slice(records.length);
        if (remaining.length) outstanding.set(line, remaining);
        else outstanding.delete(line);
      }
      pending = null;
      changed();
    }
    return false;
  }
  return {
    pending: () => running !== null,
    importedCount: () => imported,
    request() {
      if (running) return running;
      imported = 0;
      running = drain().catch(error => {
        report('Phone inbox is retained until it can be saved', error);
        return false;
      }).finally(() => { running = null; });
      return running;
    },
  };
}
