import { normalizeSchedule } from './schedule/model.js';

// Shared by the panel (src/main.js) and the MCP server (mcp/server.mjs).
// Everything here is plain data in, plain data out — no file access.
//
// File format (todos.json):
//   { "version": 1, "items": [ Item, ... ] }
// Item:
//   id, text, tag, status ("todo" | "pending" | "done" | "cancelled"),
//   createdAt, updatedAt (ms), remindAt (ms | null), notified (bool), deleted (bool)
//   schedule ({ start, end: ms, color } | null); independent of remindAt
//
// Deleted items stay in the file for a while as "tombstones" so a deletion on one
// device isn't undone by an older copy from another device.

export const NO_TAG = "其他";
export const STATUSES = ["todo", "pending", "done", "cancelled"];
const TOMBSTONE_DAYS = 30;

export function emptyData() {
  return { version: 1, items: [] };
}

export function normalize(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  return {
    version: 1,
    items: items
      .filter((it) => it && it.id != null && typeof it.text === "string")
      .map((it) => ({
        id: String(it.id),
        text: it.text,
        tag: it.tag || NO_TAG,
        status: STATUSES.includes(it.status) ? it.status : "todo",
        createdAt: Number(it.createdAt ?? it.at ?? 0),
        updatedAt: Number(it.updatedAt ?? it.at ?? 0),
        remindAt: it.remindAt ? Number(it.remindAt) : null,
        notified: !!it.notified,
        deleted: !!it.deleted,
        schedule: normalizeSchedule(it.schedule),
        ...(it.appleReminder === true ? { appleReminder: true } : {}),
        ...(it.appleReminder === true && Number.isFinite(it.phoneReminderAt) ? { phoneReminderAt: it.phoneReminderAt } : {}),
      })),
  };
}

export function newItem({ text, tag, remindAt, schedule }, now = Date.now()) {
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    text: text.trim(),
    tag: (tag || "").replace(/^#/, "").trim() || NO_TAG,
    status: "todo",
    createdAt: now,
    updatedAt: now,
    remindAt: remindAt ?? null,
    notified: false,
    deleted: false,
    schedule: normalizeSchedule(schedule),
  };
}

/** Change an item and bump its updatedAt so the change wins when merging. */
export function touch(item, changes, now = Date.now()) {
  if (Object.prototype.hasOwnProperty.call(changes, 'remindAt') || changes.deleted || ['done', 'cancelled'].includes(changes.status)) {
    delete item.phoneReminderAt;
  }
  Object.assign(item, changes);
  item.updatedAt = Math.max(now, (item.updatedAt || 0) + 1);
  return item;
}

/** Merge two copies item by item: for each id, the most recently changed version wins. */
export function merge(a, b, now = Date.now()) {
  const map = new Map();
  for (const it of [...normalize(a).items, ...normalize(b).items]) {
    const cur = map.get(it.id);
    if (!cur || it.updatedAt > cur.updatedAt) map.set(it.id, it);
  }
  const cutoff = now - TOMBSTONE_DAYS * 86400e3;
  return {
    version: 1,
    items: [...map.values()]
      .filter((it) => !(it.deleted && it.updatedAt < cutoff))
      .sort((x, y) => x.createdAt - y.createdAt),
  };
}

export const visible = (data) => data.items.filter((it) => !it.deleted);
export const isActive = (it) => it.status === "todo" || it.status === "pending";

// ---- "#work 写周报 @15:30" ----
//
// Reminder forms:
//   @15:30   @9点   @9点半   @明天9:00   @后天 8点   (time already passed today → tomorrow)
//   @20分钟后   @2小时后
// `now` is when the line was written (for phone entries, the time on the phone).
const DAY_WORDS = { 今天: 0, 明天: 1, 后天: 2 };
const RE_RELATIVE = /(^|\s)@(\d+)\s*(分钟|小时)后?(?=\s|$)/;
const RE_CLOCK = /(^|\s)@(今天|明天|后天)?\s*(\d{1,2})(?:(?:[:：]|点)(\d{1,2})?|点半)?分?(?=\s|$)/;

function parseReminder(raw, now) {
  let m = raw.match(RE_RELATIVE);
  if (m) {
    const ms = Number(m[2]) * (m[3] === "小时" ? 3600e3 : 60e3);
    return { at: now + ms, rest: raw.replace(m[0], " ") };
  }
  m = raw.match(RE_CLOCK);
  if (m) {
    const hour = Number(m[3]);
    const minute = m[0].includes("点半") ? 30 : Number(m[4] || 0);
    if (hour > 23 || minute > 59) return { at: null, rest: raw };
    const d = new Date(now);
    d.setDate(d.getDate() + (DAY_WORDS[m[2]] ?? 0));
    d.setHours(hour, minute, 0, 0);
    if (!m[2] && d.getTime() <= now) d.setDate(d.getDate() + 1);
    return { at: d.getTime(), rest: raw.replace(m[0], " ") };
  }
  return { at: null, rest: raw };
}

/**
 * Parse task text and an optional reminder, using a selected group or the first typed #tag.
 * @param {string} raw Draft text; callers using selectedTag must first remove its displayed prefix.
 * @param {number} [now=Date.now()] Reference timestamp for relative reminders.
 * @param {string|null} [selectedTag=null] Complete group selected in the UI, including spaces; null uses typed-tag parsing.
 * @returns {{tag: string, text: string, remindAt: number|null}} Task content with its group and reminder timestamp.
 */
export function parse(raw, now = Date.now(), selectedTag = null) {
  const { at, rest } = parseReminder(raw, now);
  const m = selectedTag === null ? rest.match(/(^|\s)#(\S+)/) : null;
  const tag = selectedTag ?? (m ? m[2] : NO_TAG);
  const text = (m ? rest.replace(m[0], " ") : rest).replace(/\s+/g, " ").trim();
  return { tag, text, remindAt: at };
}

// ---- Phone inbox (inbox.txt): one entry per line ----
// "2026-11-07T21:30:00+08:00 #work 写周报 @明天9点"  (the date is added by the Shortcut)
// A line without a leading date is also accepted; it is then read as "now".
export function parseInbox(content, now = Date.now()) {
  const out = [];
  for (const line of content.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    const m = s.match(/^(\d{4}-\d{2}-\d{2}T\S+)\s+(.*)$/);
    const when = m ? Date.parse(m[1]) : NaN;
    const raw = m && !Number.isNaN(when) ? m[2] : s;
    const parsed = parse(raw, Number.isNaN(when) ? now : when);
    if (parsed.text) out.push({ ...parsed, createdAt: Number.isNaN(when) ? now : when });
  }
  return out;
}

// ---- Display helpers ----
const pad = (n) => String(n).padStart(2, "0");

/**
 * Format a reminder using local calendar days and a 24-hour time.
 * @param {number} ms Reminder timestamp.
 * @param {number} now Reference timestamp for relative days.
 * @param {string} language Interface locale; defaults to Chinese for existing data consumers.
 * @returns {string} Localized display label without modifying stored reminder data.
 */
export function formatWhen(ms, now = Date.now(), language = "zh") {
  const d = new Date(ms);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - today) / 86400e3);
  const labels = language === "en"
    ? { 0: "Today", 1: "Tomorrow", 2: "In 2 days", [-1]: "Yesterday" }
    : { 0: "今天", 1: "明天", 2: "后天", [-1]: "昨天" };
  const day = labels[days] ?? `${d.getMonth() + 1}/${d.getDate()}`;
  return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-11-08 15:00" in local time — used for the MCP tools. */
export function formatLocal(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Group active items by tag, in order of first appearance; untagged last. */
export function groupByTag(items) {
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.tag)) groups.set(it.tag, []);
    groups.get(it.tag).push(it);
  }
  return [...groups.entries()].sort(([a], [b]) => (a === NO_TAG) - (b === NO_TAG));
}

/** Plain-text list for the phone (TodoBall.txt), read by the phone view. */
export function viewText(data, now = Date.now()) {
  const items = visible(data);
  const lines = [];
  const section = (status, title) => {
    const list = items.filter((it) => it.status === status);
    if (!list.length) return;
    if (title) lines.push(`—— ${title} ——`, "");
    for (const [tag, group] of groupByTag(list)) {
      lines.push(`【${tag === NO_TAG ? '想法' : tag}】`);
      for (const it of group) {
        const when = it.remindAt ? `  ⏰ ${formatWhen(it.remindAt, now)}` : "";
        lines.push(`☐ ${it.text}${when}`);
      }
      lines.push("");
    }
  };
  const d = new Date(now);
  lines.push(`TodoBall · 更新于 ${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`, "");
  section("todo", "");
  section("pending", "搁置");
  if (!items.some((it) => isActive(it))) lines.push("没有待办了");
  return lines.join("\n").trimEnd() + "\n";
}
