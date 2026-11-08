import { getLanguage, onLanguageChange, t, translatePage } from './i18n/index.js';
import { createSettings } from './settings/controller.js';
import { createShortcuts } from './shortcut/controller.js';
import { formatShortcut } from './shortcut/model.js';
import { createWorkspace } from "./workspace.js";
import { createTimers } from "./timer/controller.js";
import { createShell } from "./shell/controller.js";
import { createSchedule } from './schedule/controller.js';
import { createProtocol } from './protocol/controller.js';
import { MAX_NOTES_LENGTH, parseProtocol } from './protocol/model.js';
import { scheduleDay } from './schedule/model.js';
import { createItemAction } from './todo/action-button.js';
import { createReminderPicker } from './todo/reminder-picker.js';
import { formatReminderTime } from './todo/reminder-time.js';
import { defaultReminderTime } from './todo/reminder-default.js';
import { prepareInbox, remainingInbox } from './phone/inbox.js';
import { createPhoneSync } from './phone/sync.js';
import { createCaptureImporter } from './phone/importer.js';
import {
  emptyData, normalize, merge, newItem, touch, parse, NO_TAG,
  visible, isActive, groupByTag, formatWhen, viewText,
} from "./core.js";

// ---- Tauri bridge ----
// Opened in a normal browser (for previewing), files are faked with localStorage.
const T = window.__TAURI__;
const fakeFiles = {
  storage_info: () => ({ dir: null, icloud: false }),
  read_text: ({ name }) => localStorage.getItem("file:" + name),
  write_data: ({ json, view }) => {
    localStorage.setItem("file:todos.json", json);
    localStorage.setItem("file:待办.txt", view);
  },
  write_protocol: ({ json, expectedRevision }) => {
    const current = parseProtocol(localStorage.getItem('file:protocol.json'));
    if (current.revision !== expectedRevision) throw new Error('protocol_conflict');
    if (parseProtocol(json).notes.length > MAX_NOTES_LENGTH) throw new Error('invalid_protocol');
    localStorage.setItem('file:protocol.json', json);
  },
  consume_inbox: ({ processed }) => localStorage.setItem('file:inbox.txt', remainingInbox(localStorage.getItem('file:inbox.txt') || '', processed)),
  read_phone_captures: () => [],
};
const invoke = async (cmd, args) =>
  T ? T.core.invoke(cmd, args) : Promise.resolve(fakeFiles[cmd]?.(args));
const listen = (ev, fn) => (T ? T.event.listen(ev, fn) : Promise.resolve());

// ---- State ----
const LEGACY_KEY = "floattodo.items.v1"; // where v0.1 kept items, before the iCloud file
const SETTINGS = "floattodo.settings.v1"; // per-computer settings stay local

let data = emptyData();
let dataLoaded = false;
let settings = Object.assign({ pinned: false, ghostOpacity: 35, hoverExpand: true }, loadLocal(SETTINGS, {}));
let tab = "todo";
let reminderDraft = null;
let storageInfo = null;
let remindersReady = false;
let editing = null; // id of the item whose reminder picker is open

function loadLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const saveSettings = () => localStorage.setItem(SETTINGS, JSON.stringify(settings));

// ---- File sync ----
async function readDisk() {
  const txt = await invoke("read_text", { name: "todos.json" });
  if (txt == null) return emptyData();
  try {
    const parsed = JSON.parse(txt);
    if (!Array.isArray(parsed?.items)) return null;
    return normalize(parsed);
  } catch { return null; } // A partial sync is unknown data, not an empty task list.
}

// Writes are queued so two saves never overlap. Each save re-reads the file and merges,
// so changes made meanwhile by the MCP server or another computer are kept.
let writing = Promise.resolve();
function persist() {
  writing = writing.catch(() => {}).then(async () => {
    const disk = await readDisk();
    if (!disk) throw new Error('Task data is not ready to merge');
    data = merge(disk, data);
    await invoke("write_data", { json: JSON.stringify(data, null, 1), view: viewText(data) });
    dataLoaded = true;
    timers.updateTasks(data.items, true);
    schedule.updateItems(data.items);
    phoneSync.setDataReady(true);
    void phoneSync.sync();
  });
  return writing;
}

// todos.json changed on disk (MCP, other computer): merge it in.
async function reload() {
  const disk = await readDisk();
  if (!disk) return;
  data = merge(data, disk);
  dataLoaded = true;
  render(false);
  phoneSync.setDataReady(true);
  void phoneSync.sync();
}

// Lines added on the phone: turn them into items, then remove them from the inbox.
let importing = false;
async function importInbox() {
  if (importing) return;
  importing = true;
  try {
    let previous = '';
    for (let pass = 0; pass < 5; pass++) {
      const content = await invoke("read_text", { name: "inbox.txt" });
      if (!content || !content.trim() || content === previous) return;
      previous = content;
      const batch = prepareInbox(content, data.items);
      if (!batch.processed) return;
      data.items.push(...batch.items);
      await persist();
      await invoke("consume_inbox", { processed: batch.processed });
      render(false);
    }
  } catch (error) {
    console.error('Phone inbox is retained until it can be saved', error);
  } finally {
    importing = false;
  }
}

listen("file-changed", (e) => e.payload === 'protocol.json' ? protocol.reload() : (e.payload === "inbox.txt" ? importInbox() : reload()));
window.addEventListener('storage', event => { if (!T && event.key === 'file:protocol.json') protocol.reload(); });

// ---- Elements ----
const $ = (id) => document.getElementById(id);
const list = $("list"), input = $("input"), pinBtn = $("pin"), ghostBtn = $("ghost");
const shortcuts = createShortcuts({ invoke, listen });
const phoneSync = createPhoneSync({ invoke, preview: !T });
const shell = createShell({ isPinned: () => settings.pinned, isHoverEnabled: () => settings.hoverExpand === true, matchesShortcut: event => shortcuts.matches(event), onExpanded: () => workspace.focus() });
const timers = createTimers({
  root: $("timer-page"),
  isVisible: () => !document.hidden && !$("timer-page").hidden && $("shell").dataset.mode === 'expanded' && !document.body.classList.contains('ghost'),
  onChange: () => syncReminders(),
  onIndicator({ running, finished, display }) {
    $("timer-dot").hidden = !running && !finished;
    $("timer-dot").classList.toggle("finished", finished);
    $("timer-tab").setAttribute("aria-label", t(finished ? "timerFinished" : running ? "timerRunning" : "timer"));
    shell.updateTimer({ running, finished, display });
  },
});
const preferences = createSettings({
  root: $("settings-page"),
  shortcuts, preview: !T, phoneSync, invoke,
  isHoverEnabled: () => settings.hoverExpand === true,
  onHoverChange(enabled) { settings.hoverExpand = enabled; saveSettings(); },
  getOpacity: () => settings.ghostOpacity,
  onOpacityChange(value) { settings.ghostOpacity = value; applyOpacity(); saveSettings(); },
});
const schedule = createSchedule({
  root: $('schedule-page'),
  onSave(id, value) {
    if (id) {
      const item = find(id);
      if (!item || item.deleted || !['todo', 'done'].includes(item.status)) return false;
      touch(item, value);
    } else data.items.push(newItem(value));
    render(); return true;
  },
  onRemove(id) { change(id, { schedule: null }); },
});
const protocol = createProtocol({
  root: $('protocol-page'), invoke, preview: !T,
});
const workspace = createWorkspace(
  { todo: () => input.focus(), schedule: () => schedule.focus(), timer: () => timers.focus(), protocol: () => protocol.focus(), settings: () => preferences.focus() },
  { onShow: page => { if (page === 'timer') timers.show(); } },
);
const captures = createCaptureImporter({
  invoke, items: () => data.items, append: items => data.items.push(...items), persist,
  changed: () => render(false), report: issue => phoneSync.setCaptureIssue(issue),
});
listen('phone-captures-changed', () => { if (dataLoaded) void captures.request(); });
function editSchedule(id) { workspace.show('schedule'); schedule.edit(id); }

function renderDate() {
  $("date").textContent = new Date().toLocaleDateString(getLanguage() === "en" ? "en-US" : "zh-CN", {
    month: "long", day: "numeric", weekday: "long",
  });
}

// ---- Adding ----
$("add").addEventListener("submit", (e) => {
  e.preventDefault();
  const parsed = parse(input.value);
  if (!parsed.text) return;
  data.items.push(newItem(parsed));
  // Keep the "#tag " so several items in a row go to the same group.
  input.value = parsed.tag !== "其他" ? `#${parsed.tag} ` : "";
  tab = "todo";
  render();
});

// ---- Changes ----
const find = (id) => data.items.find((x) => x.id === String(id));

function change(id, changes) {
  const it = find(id);
  if (it) touch(it, changes);
  render();
}
const setStatus = (id, status) => change(id, { status });
const remove = (id) => change(id, { deleted: true });
function setReminder(id, at) {
  editing = null;
  reminderDraft = null;
  change(id, { remindAt: at, notified: false });
}

// Hover buttons shown on each item, per tab. "remind" adds or clears a reminder.
const ACTIONS = {
  todo: [["scheduleAdd", "schedule"], ["remind", "remind"], ["pending", "pending"], ["cancelAction", "cancelled"], ["delete", null]],
  pending: [["remind", "remind"], ["moveBack", "todo"], ["cancelAction", "cancelled"], ["delete", null]],
  done: [["delete", null]],
  cancelled: [["moveBack", "todo"], ["delete", null]],
};

// ---- Reminders: handed to the Rust side, which fires the notifications ----
function syncReminders() {
  if (!remindersReady) return;
  const list = visible(data)
    .filter((it) => isActive(it) && it.remindAt && !it.notified && it.phoneReminderAt !== it.remindAt && !phoneSync.manages(it))
    .map((it) => ({ id: it.id, text: it.text, at: it.remindAt }));
  const countdown = timers.reminder();
  if (countdown) list.push(countdown);
  invoke("set_reminders", { list });
}

const reminderListener = listen("reminder-fired", (e) => {
  if (!timers.handleReminder(e.payload)) change(e.payload, { notified: true });
});
phoneSync.subscribe(syncReminders);

function picker(it) {
  return createReminderPicker({
    value: reminderDraft ?? formatReminderTime(defaultReminderTime(it)),
    hasReminder: !!it.remindAt,
    onDraft(value) { reminderDraft = value; },
    onConfirm(at) { setReminder(it.id, at); },
    onDismiss() { if (it.remindAt) setReminder(it.id, null); else { editing = null; reminderDraft = null; render(false); } },
  });
}

// ---- Floating ball: completed / current todos, plus overdue state ----
let ballState = { done: 0, count: 0, due: false };
function updateBall(items) {
  const now = Date.now();
  ballState = {
    done: items.filter((it) => it.status === "done").length,
    count: items.filter((it) => it.status === "todo").length,
    due: items.some((it) => isActive(it) && it.remindAt && it.remindAt <= now),
  };
  shell.updateCount(ballState);
}


// ---- Rendering ----
// save=false when only redrawing (e.g. after loading from disk).
function render(save = true) {
  if (save) persist().catch(error => console.error('Save failed', error));
  syncReminders();

  const items = visible(data);
  timers.updateTasks(data.items, dataLoaded);
  schedule.updateItems(data.items);
  updateBall(items);
  for (const b of document.querySelectorAll("#tabs button")) {
    const n = items.filter((x) => x.status === b.dataset.status).length;
    b.classList.toggle("active", b.dataset.status === tab);
    b.querySelector(".tab-count").textContent = n || "";
  }

  const shown = items.filter((x) => x.status === tab);
  list.innerHTML = "";
  if (!shown.length) {
    list.innerHTML = `<div class="empty">${t(tab === "todo" ? "emptyTodo" : "empty")}</div>`;
    return;
  }

  for (const [tag, group] of groupByTag(shown)) {
    const title = document.createElement("div");
    title.className = "group-title";
    title.textContent = tag === NO_TAG ? t("other") : tag;
    list.appendChild(title);

    for (const it of group) {
      const row = document.createElement("div");
      row.className = `item ${it.status}`;

      const check = document.createElement("button");
      check.className = "check";
      check.title = t(isActive(it) ? "done" : "restoreTodo");
      check.onclick = () => setStatus(it.id, isActive(it) ? "done" : "todo");

      const text = document.createElement("div");
      text.className = "text";
      text.textContent = it.text;
      if (it.schedule && ['todo', 'done'].includes(it.status)) {
        const planned = document.createElement('button');
        planned.type = 'button'; planned.className = 'when schedule-when';
        const ending = scheduleDay(it.schedule.start) === scheduleDay(it.schedule.end)
          ? formatReminderTime(it.schedule.end).slice(11) : formatWhen(it.schedule.end, Date.now(), getLanguage());
        planned.textContent = '▦ ' + formatWhen(it.schedule.start, Date.now(), getLanguage()) + ' → ' + ending;
        planned.title = t('scheduleEdit'); planned.setAttribute('aria-label', t('scheduleEdit') + ': ' + it.text);
        planned.onclick = () => editSchedule(it.id); text.append(planned);
      }
      if (it.remindAt && isActive(it)) {
        const when = document.createElement("button");
        when.type = "button";
        when.className = "when" + (it.remindAt <= Date.now() ? " due" : "");
        when.textContent = "⏰ " + formatWhen(it.remindAt, Date.now(), getLanguage());
        when.title = t("editReminder");
        when.setAttribute("aria-label", t("editReminder") + ": " + formatWhen(it.remindAt, Date.now(), getLanguage()));
        when.onclick = () => { editing = it.id; reminderDraft = null; render(false); };
        text.appendChild(when);
      }

      const actions = document.createElement("div");
      actions.className = "actions";
      for (const [label, to] of ACTIONS[it.status]) {
        const action = to === "remind" && it.remindAt ? "clearReminder" : to || "delete";
        const b = createItemAction({ action, label: t(action === "clearReminder" ? action : label), onClick: () => {
          if (to === 'schedule') editSchedule(it.id);
          else if (to === "remind") {
            if (it.remindAt) setReminder(it.id, null);
            else { editing = it.id; reminderDraft = null; render(false); }
          }
          else if (to) setStatus(it.id, to);
          else remove(it.id);
        } });
        actions.appendChild(b);
      }

      row.append(check, text, actions);
      list.appendChild(row);
      if (editing === it.id) list.appendChild(picker(it));
    }
  }
}

for (const b of document.querySelectorAll("#tabs button")) {
  b.addEventListener("click", () => { tab = b.dataset.status; render(false); });
}

// ---- Pin ----
function applyPin() {
  pinBtn.classList.toggle("on", settings.pinned);
  pinBtn.setAttribute("aria-pressed", String(settings.pinned));
  invoke("set_pinned", { pinned: settings.pinned });
}
pinBtn.addEventListener("click", () => {
  settings.pinned = !settings.pinned;
  applyPin();
  saveSettings();
});

// ---- Ghost ----
function applyGhost(on) {
  if (on && workspace.prepareGhost()) {
    tab = "todo";
    render(false);
  }
  document.body.classList.toggle("ghost", on);
}
ghostBtn.addEventListener("click", () => {
  applyGhost(true);
  invoke("set_ghost", { ghost: true });
});
listen("ghost-changed", (e) => applyGhost(e.payload));

function applyOpacity() {
  document.documentElement.style.setProperty("--ghost-opacity", settings.ghostOpacity / 100);
}

document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.key !== "Escape") return;
  if (schedule.dismiss()) return;
  if (editing) { editing = null; render(false); }
  else if (!settings.pinned) shell.collapse();
});

window.addEventListener("focus", () => { renderDate(); render(false); workspace.focus(); });
setInterval(() => render(false), 60e3); // refresh "due" highlighting
// A single coalesced request checks for delayed iCloud records while the app is open.
setInterval(() => {
  if (!dataLoaded) return;
  void phoneSync.sync(); void captures.request(); void importInbox();
}, 30e3);

function applyLanguage() {
  document.documentElement.lang = getLanguage() === "en" ? "en" : "zh-CN";
  translatePage();
  renderDate();
  if (storageInfo) $("date").title = t("storage", { dir: storageInfo.dir || t("previewStorage") });
  timers.refreshLanguage();
  preferences.refresh();
  schedule.refreshLanguage();
  protocol.refreshLanguage();
  refreshShortcutHints();
  render(false);
  invoke("set_language", { language: getLanguage() }).catch(console.error);
}
function refreshShortcutHints() {
  const state = shortcuts.getState();
  const shortcut = formatShortcut(state.shortcut, /Mac/.test(navigator.platform));
  const label = t(state.shortcut ? 'ghost' : 'ghostNoShortcut', { shortcut });
  ghostBtn.title = label;
  ghostBtn.setAttribute('aria-label', label);
  $("ghost-hint").textContent = t(state.shortcut ? 'ghostHint' : 'ghostHintNoShortcut', { shortcut });
  document.body.dataset.shortcutRecording = String(state.recording || state.pending);
}
shortcuts.subscribe(refreshShortcutHints);
onLanguageChange(applyLanguage);
applyLanguage();

// ---- Start ----
async function start() {
  renderDate();
  applyPin();
  applyOpacity();
  await shell.ready();
  preferences.initialize();
  await shortcuts.initialize();
  await phoneSync.initialize();
  await reminderListener;
  remindersReady = true;
  syncReminders();

  // The storage may need a moment to be ready right after launch.
  let info;
  for (let i = 0; i < 30 && !info; i++) {
    try { info = await invoke("storage_info"); }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  if (info) {
    storageInfo = info;
    $("date").title = t("storage", { dir: info.dir || t("previewStorage") });
    $("local-only").hidden = info.icloud;
  }

  const disk = await readDisk();
  if (disk) { data = disk; dataLoaded = true; phoneSync.setDataReady(true); }

  // One-time move of items saved by v0.1 (inside the app) into the file.
  const legacy = loadLocal(LEGACY_KEY, null);
  if (Array.isArray(legacy) && legacy.length) {
    data = merge(data, { items: legacy });
    await persist();
    localStorage.removeItem(LEGACY_KEY);
  }

  render(false);
  await protocol.reload();
  await importInbox();
  if (dataLoaded) await captures.request();
  if (dataLoaded) void phoneSync.sync();
}
start();
