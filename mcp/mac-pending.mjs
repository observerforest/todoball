// Only new items created by this process can enter the offline queue.
// The desktop owns synchronization and acknowledgement.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ensure, publish, readLocal, unavailable, withTaskLock } from './mac-storage-files.mjs';

const limit = 1024 * 1024;
const timestamp = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;

export function savePending(home, source, item) {
  const bytes = Buffer.from(JSON.stringify(item));
  if (bytes.length > limit || typeof item.id !== 'string' || !/^[a-z0-9-]{1,100}$/.test(item.id)
      || Object.keys(item).length !== 10 || typeof item.text !== 'string' || !item.text.trim()
      || typeof item.tag !== 'string' || item.status !== 'todo' || item.deleted !== false || item.notified !== false
      || !timestamp(item.createdAt) || item.updatedAt !== item.createdAt
      || (item.remindAt !== null && !timestamp(item.remindAt)) || item.schedule !== null) throw new Error('pending_invalid');
  withTaskLock(home, () => {
    if (!source.offline()) unavailable();
    const dir = path.join(home, '.todoball/pending-captures');
    if (ensure(home, dir).mode & 0o077n) unavailable();
    const file = path.join(dir, item.id + '.json');
    const previous = readLocal(file, limit, true);
    if (!previous) publish(home, file, bytes);
    else if (!isDeepStrictEqual(JSON.parse(previous), item)) throw new Error('pending_conflict');
  });
}
