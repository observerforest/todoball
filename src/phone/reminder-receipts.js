/**
 * Reconcile a batch of confirmations against the latest persisted task snapshot.
 * Recompute both patches and acknowledged files on every compare-and-swap retry.
 * @param {Array<{record: object, receipt: {id: string, remindAt: number}}>} confirmations Validated files.
 * @param {Function} transact Serialized repository transaction with merged and on-disk tasks.
 * @returns {Promise<object[]>} Files whose task already existed on disk and whose disposition is durable.
 */
export async function applyReminderReceipts(confirmations, transact) {
  let acknowledged = [];
  await transact((items, persisted) => {
    acknowledged = [];
    const onDisk = new Map(persisted.map(item => [item.id, item]));
    const current = new Map(items.map(item => [item.id, item]));
    const patches = [];
    const scheduled = new Set();
    for (const { record, receipt } of confirmations) {
      const item = current.get(receipt.id);
      // iCloud can deliver the receipt first. An edit present only in memory
      // also needs its own durable write before we can retire this file.
      if (!item || onDisk.get(receipt.id)?.updatedAt !== item.updatedAt) continue;
      acknowledged.push(record);
      if (scheduled.has(item.id) || item.deleted || item.status !== 'todo' || item.notified ||
          item.appleReminder || item.remindAt !== null || item.createdAt !== item.updatedAt) continue;
      // The only eligible state is the original plain capture. A changed
      // timestamp can also mean the user explicitly removed a later alarm.
      scheduled.add(item.id);
      patches.push({ id: item.id, changes: {
        remindAt: receipt.remindAt, appleReminder: true, phoneReminderAt: receipt.remindAt,
      } });
    }
    return acknowledged.length ? patches : null;
  });
  return acknowledged;
}
