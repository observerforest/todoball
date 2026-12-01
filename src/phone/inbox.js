import { newItem, parseInbox } from '../core.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/;
const zonedTime = value => typeof value === 'string' && ZONED_DATE.test(value) && Number.isFinite(Date.parse(value));

/**
 * Validate a phone confirmation without accepting a task body or a mismatched filename.
 * @param {string} name Basename returned by the native inbox reader.
 * @param {unknown} value Parsed JSON with only the original UUID and zoned alarm time.
 * @returns {{id: string, remindAt: number}|null} Confirmed alarm time in milliseconds.
 */
export function phoneReminderReceipt(name, value) {
  if (typeof value?.id !== 'string' || !UUID.test(value.id) ||
      ![`${value.id}.reminder.json`, `${value.id}.reminder.txt`].includes(name) ||
      !zonedTime(value.remindAt) || Object.keys(value).length !== 2) return null;
  // Date.parse normalizes dates such as February 30 and 24:00. Native
  // acknowledgement rejects these; check the wall clock before applying it.
  const wall = value.remindAt.slice(0, 19);
  if (new Date(wall + 'Z').toISOString().slice(0, 19) !== wall) return null;
  return { id: value.id, remindAt: Date.parse(value.remindAt) };
}

/**
 * Validate a Shortcut capture without interpreting phone text as reminder syntax.
 * @param {unknown} value Parsed JSON from one inbox line.
 * @returns {object|null} A task with the phone's stable ID, or null for an incomplete/unsupported capture.
 */
export function phoneCapture(value) {
  if (value?.kind !== 'todoball.capture' || value.version !== 1 ||
      typeof value.id !== 'string' || !UUID.test(value.id) ||
      typeof value.text !== 'string' || !value.text.trim() || value.text.length > 8000 ||
      !zonedTime(value.createdAt) ||
      !(value.remindAt === null || zonedTime(value.remindAt)) ||
      !(value.appleReminder === undefined || typeof value.appleReminder === 'boolean') ||
      (value.appleReminder && value.remindAt === null)) return null;
  const raw = value.text.trim();
  const tag = raw.match(/(^|\s)#(\S+)/);
  const withoutTag = (tag ? raw.replace(tag[0], ' ') : raw).trim();
  const item = newItem({ text: withoutTag || raw, tag: withoutTag ? tag?.[2] : undefined, remindAt: value.remindAt === null ? null : Date.parse(value.remindAt) }, Date.parse(value.createdAt));
  item.id = value.id;
  if (value.appleReminder) {
    item.appleReminder = true;
    // The shortcut already created this exact alarm, even before the Mac sees it.
    item.phoneReminderAt = item.remindAt;
  }
  return item;
}

/**
 * Prepare an inbox batch, preserving malformed JSON and ignoring already imported IDs.
 * @param {string} content Current inbox contents; each capture occupies one JSON line.
 * @param {object[]} existing Existing tasks, including deletion tombstones.
 * @param {number} now Clock used for legacy text lines without an explicit timestamp.
 * @returns {{items: object[], processed: string, invalid: number}} New tasks and only the lines safe to acknowledge after a successful save.
 */
export function prepareInbox(content, existing, now = Date.now()) {
  const known = new Set(existing.map(item => item.id));
  const items = [], processed = [];
  let invalid = 0;
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let incoming;
    if (trimmed.startsWith('{')) {
      try { incoming = phoneCapture(JSON.parse(trimmed)); } catch { incoming = null; }
      if (!incoming) { invalid++; continue; }
    } else {
      const entry = parseInbox(line, now)[0];
      if (entry) incoming = newItem(entry, entry.createdAt);
    }
    processed.push(line);
    if (!incoming || known.has(incoming.id)) continue;
    known.add(incoming.id);
    items.push(incoming);
  }
  return { items, processed: processed.join('\n'), invalid };
}

/**
 * Remove acknowledged whole lines while preserving partial or newly appended captures.
 * @param {string} current Current inbox, potentially newer than the imported snapshot.
 * @param {string} processed Validated lines that have already been saved.
 * @returns {string} Remaining inbox content.
 */
export function remainingInbox(current, processed) {
  const done = new Set(processed.split(/\r?\n/));
  return current.split(/\r?\n/).filter(line => !done.has(line)).join('\n');
}
