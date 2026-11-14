import { phoneCapture } from './inbox.js';

/**
 * Drain immutable phone capture files, acknowledging only after a successful save.
 * @param {{invoke: Function, items: () => object[], append: (items: object[]) => void, persist: () => Promise<unknown>, changed: () => void, report: (state: {invalid: number, failed: boolean}) => void}} options Storage and task-model operations.
 * @returns {{request: () => Promise<boolean>, pending: () => boolean, importedCount: () => number}} Coalesced importer; true means an empty, valid batch confirmed completion. Bounded or stalled work returns false for later catch-up.
 */
export function createCaptureImporter({ invoke, items, append, persist, changed, report }) {
  let running = null, imported = 0;
  async function drain() {
    let previous = '';
    for (let pass = 0; pass < 10; pass++) {
      const records = await invoke('read_phone_captures');
      if (!Array.isArray(records)) throw new Error('capture_read_failed');
      let invalid = 0;
      const valid = [];
      for (const record of records) {
        let item;
        try { item = phoneCapture(JSON.parse(record.content)); } catch { item = null; }
        if (!item || ![`${item.id}.json`, `${item.id}.txt`].includes(record.name)) { invalid++; continue; }
        valid.push({ record, item });
      }
      report({ invalid, failed: false });
      if (!valid.length) return invalid === 0;
      // Unchanged records can remain after a failed acknowledgement. Never spin.
      const signature = JSON.stringify(valid.map(({ record }) => record));
      if (signature === previous) return false;
      previous = signature;
      const known = new Set(items().map(item => item.id));
      const additions = [];
      for (const { item } of valid) {
        if (known.has(item.id)) continue;
        known.add(item.id); additions.push(item);
      }
      append(additions);
      await persist();
      imported += additions.length;
      for (const { record } of valid) {
        await invoke('ack_phone_capture', { name: record.name, content: record.content });
      }
      changed();
      // Read again even when no event arrived: file watchers may coalesce writes.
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
        report({ invalid: 0, failed: true });
        console.error('Phone capture files retained for retry', error);
        return false;
      }).finally(() => { running = null; });
      return running;
    },
  };
}
