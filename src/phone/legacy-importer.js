import { prepareInbox } from './inbox.js';

/**
 * Import the legacy line-based inbox, joining existing work and retaining unsaved lines.
 * @param {{invoke: Function, items: Function, append: Function, persist: Function, changed: Function, report?: Function}} options Storage and task-model hooks. Call only when task data is ready.
 * @returns {{request: () => Promise<boolean>, pending: () => boolean, importedCount: () => number}} True only after all available lines were saved and consumed; retries remain caller-controlled.
 */
export function createLegacyImporter({ invoke, items, append, persist, changed, report = console.error }) {
  let running = null, imported = 0;
  async function drain() {
    let previous = '', invalid = false;
    for (let pass = 0; pass < 5; pass++) {
      const content = await invoke('read_text', { name: 'inbox.txt' });
      if (!content || !content.trim()) return !invalid;
      if (content === previous) return false;
      previous = content;
      const batch = prepareInbox(content, items());
      invalid ||= batch.invalid > 0;
      if (!batch.processed) return !invalid;
      append(batch.items);
      await persist();
      imported += batch.items.length;
      await invoke('consume_inbox', { processed: batch.processed });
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
