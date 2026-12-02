import { phoneCapture, phoneReminderReceipt } from './inbox.js';
import { applyReminderReceipts } from './reminder-receipts.js';

/**
 * Drain immutable phone capture files, acknowledging only after a successful save.
 * @param {{invoke: Function, items: () => object[], append: (items: object[]) => void, persist: () => Promise<unknown>, transact: Function, changed: () => void, report: (state: {invalid: number, failed: boolean}) => void}} options Storage and task-model operations.
 * @returns {{request: () => Promise<boolean>, pending: () => boolean, importedCount: () => number}} Coalesced importer; true means an empty, valid batch confirmed completion. Bounded or stalled work returns false for later catch-up.
 */
export function createCaptureImporter({ invoke, items, append, persist, transact, changed, report }) {
  let running = null, imported = 0;
  async function drain() {
    let previous = '', waitingForBody = false;
    for (let pass = 0; pass < 10; pass++) {
      const records = await invoke('read_phone_captures');
      if (!Array.isArray(records)) throw new Error('capture_read_failed');
      let invalid = 0;
      const captures = [], confirmations = [];
      for (const record of records) {
        let payload;
        try { payload = JSON.parse(record.content); } catch { invalid++; continue; }
        // The original receipt has no version. Future formats stay in place for an update.
        if (payload && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, 'version') &&
            (record.name.includes('.reminder.') || payload.version !== 1)) continue;
        const receipt = phoneReminderReceipt(record.name, payload);
        if (receipt) { confirmations.push({ record, receipt }); continue; }
        const item = phoneCapture(payload);
        if (!item || ![`${item.id}.json`, `${item.id}.txt`].includes(record.name)) { invalid++; continue; }
        captures.push({ record, item });
      }
      report({ invalid, failed: false });
      if (!captures.length && !confirmations.length) return invalid === 0;
      // Give the round-robin reader another pass for an out-of-order body.
      // A stable orphan is a normal iCloud wait, unlike a failed acknowledgement.
      const signature = JSON.stringify(records);
      if (signature === previous) return waitingForBody && invalid === 0;
      previous = signature;
      const ready = [];
      if (captures.length) {
        const known = new Set(items().map(item => item.id));
        const additions = [];
        for (const { record, item } of captures) {
          ready.push(record);
          if (known.has(item.id)) continue;
          known.add(item.id); additions.push(item);
        }
        append(additions);
        await persist();
        imported += additions.length;
      }
      if (confirmations.length) {
        ready.push(...await applyReminderReceipts(confirmations, transact));
      }
      waitingForBody = ready.length === 0;
      for (const record of ready) {
        await invoke('ack_phone_capture', { name: record.name, content: record.content });
      }
      if (ready.length) changed();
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
