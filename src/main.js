import { createMovedChecks } from './phone/moved-checks.js';
import { createSourceController } from './storage/source-controller.js';
import { createLoginPreference } from './settings/login-preference.js';
import { attachLoginPrompt } from './settings/login-prompt.js';
import { bindQuitWindow } from './quit/window.js';
import { waitForUpdateSave } from './quit/update-save.js';
import { getLanguage, onLanguageChange, t, translatePage } from './i18n/index.js';
import { createSettings } from './settings/controller.js';
import { createShortcuts } from './shortcut/controller.js';
import { formatShortcut } from './shortcut/model.js';
import { createWorkspace } from "./workspace.js";
import { navigationDate } from './navigation/date-label.js';
import { createFocusNavigation } from './navigation/focus.js';
import { createTimers } from "./timer/controller.js";
import { createShell } from "./shell/controller.js";
import { createQuickCapture } from './capture/controller.js';
import { createDetachedCaptureState } from './capture/detached-state.js';
import { createWindowLayer } from './shell/window-layer.js';
import { createTheme } from './theme/controller.js';
import { createSchedule } from './schedule/controller.js';
import { planOverdueToday } from './schedule/day-tasks.js';
import { createReminderPopover } from './todo/reminder-popover.js';
import { createProtocol } from './protocol/controller.js';
import { MAX_NOTES_LENGTH, parseProtocol } from './protocol/model.js';
import { createTodoRow } from './todo/row.js';
import { createStatusMenu } from './todo/status-menu.js';
import { createUndo } from './todo/undo.js';
import { createCompletion } from './todo/completion.js';
import { createUpdater } from './updater/controller.js';
import { nativeUpdater } from './updater/native.js';
import { createReconnectNotice } from './updater/reconnect-notice.js';
import { appVersion } from './about/generated.js';
import { hasActiveTimers, prepareUpdateStorage, updateBlocker } from './updater/storage-guard.js';
import { createGroupTitle } from './todo/group-title.js';
import { parseGroupInput } from './todo/group-input.js';
import { createReminderPicker } from './todo/reminder-picker.js';
import { formatReminderTime } from './todo/reminder-time.js';
import { defaultReminderTime } from './todo/reminder-default.js';
import { remainingInbox } from './phone/inbox.js';
import { createLegacyImporter } from './phone/legacy-importer.js';
import { createPhoneSync } from './phone/sync.js';
import { createReminderBridge } from './reminders/bridge.js';
import { isReminderReceipt, taskForReminderReceipt } from './reminders/receipt.js';
import { createCaptureImporter } from './phone/importer.js';
import { renderBlockedDrafts } from './storage/blocked-drafts.js';
import { createTaskRepository } from './storage/task-repository.js';
import { createTaskLifecycle } from './storage/task-lifecycle.js';
import { renderStorageStatus, storageBlockMessage } from './storage/status.js';
import { createDataSync } from './storage/sync.js';
import { createSyncButton } from './storage/sync-button.js';
import { writePreviewTasks } from './storage/preview-files.js';
import {
  emptyData, newItem, touch, NO_TAG,
  visible, isActive, groupByTag,
} from "./core.js";

// ---- Tauri bridge ----
// Opened in a normal browser (for previewing), files are faked with localStorage.
const T = window.__TAURI__;
const fakeFiles = {
  storage_info: () => ({ dir: null, icloud: false }),
  read_text: ({ name }) => localStorage.getItem("file:" + name),
  write_data_if_unchanged: args => writePreviewTasks(localStorage, args),
  write_protocol: ({ json, expectedRevision }) => {
    const current = parseProtocol(localStorage.getItem('file:protocol.json'));
    if (current.revision !== expectedRevision) throw new Error('protocol_conflict');
    if (parseProtocol(json).notes.length > MAX_NOTES_LENGTH) throw new Error('invalid_protocol');
    localStorage.setItem('file:protocol.json', json);
  },
  consume_inbox: ({ expected, processed }) => localStorage.setItem('file:inbox.txt',
    remainingInbox(localStorage.getItem('file:inbox.txt'), processed, expected)),
  read_phone_captures: () => [],
};
const invoke = async (cmd, args) =>
  T ? T.core.invoke(cmd, args) : Promise.resolve(fakeFiles[cmd]?.(args));
const listen = (ev, fn) => (T ? T.event.listen(ev, fn) : Promise.resolve());

// ---- State ----
const LEGACY_KEY = "todoball.items.v1"; // legacy local-only items, before the shared file
const SETTINGS = "todoball.settings.v1"; // per-computer settings stay local

let data = emptyData();
let dataLoaded = false;
let storageWaitReason;
let blockedTaskMessage = '';
let settings = Object.assign({ pinned: false, ghostOpacity: 35, hoverExpand: false, alwaysOnTop: false, theme: 'system', autoCheckUpdates: true, mcpReconnectNoticeInstallId: null }, loadLocal(SETTINGS, {}));
let storageLocked = false, installingUpdate = false;
let quitting = false;
function refreshStorageLock() {
  storageLocked = quitting || installingUpdate;
  $('shell').inert = storageLocked;
  if (!storageLocked) refreshStorageStatus();
}
let tab = "todo";
let reminderDraft = null;
let storageInfo = null;
let remindersReady = false;
let editing = null; // id of the item whose reminder picker is open

function loadLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const saveSettings = () => localStorage.setItem(SETTINGS, JSON.stringify(settings));
const theme = createTheme({
  root: document.documentElement, media: window.matchMedia('(prefers-color-scheme: dark)'),
  read: () => settings.theme,
  save(mode) { settings.theme = mode; saveSettings(); },
});

// ---- File sync ----
function persist() { return repository.save(); }
function reload() { if (!storageLocked) return taskLifecycle.reload(); }

function importInbox() { return dataLoaded && !storageLocked ? inboxImporter.request() : Promise.resolve(false); }

// ---- Elements ----
const $ = (id) => document.getElementById(id);
const list = $("list"), input = $("input"), pinBtn = $("pin"), ghostBtn = $("ghost");
const shortcuts = createShortcuts({ invoke, listen, capture: { storageKey: 'todoball.capture.shortcut.v1', defaultShortcut: 'Alt+Shift+KeyN' } });
const phoneSync = createPhoneSync({ invoke, preview: !T });
const windowLayer = createWindowLayer({
  invoke, preview: !T,
  read: () => settings.alwaysOnTop === true,
  save(enabled) { settings.alwaysOnTop = enabled; saveSettings(); },
});
let expandingTimerMode = null;
const shell = createShell({ isPinned: () => settings.pinned, isHoverEnabled: () => settings.hoverExpand === true, isInteractionLocked: () => storageLocked, matchesShortcut: event => shortcuts.matches(event),
  matchesCaptureShortcut: event => shortcuts.capture.matches(event), onCapture: () => quickCapture.focus(), capturePending: () => quickCapture.pending(),
  onStopPointExtend: () => timers.extendStop(), onStopPointEnd: () => timers.reset('stopwatch'),
  onTimerOpen: kind => { expandingTimerMode = kind; }, onExpanded: () => {
  if (expandingTimerMode) { const kind = expandingTimerMode; expandingTimerMode = null; openTimer(kind); }
  else workspace.focus();
} });
const detachedCapture = createDetachedCaptureState({ onSaved: () => {
  void Promise.resolve(reload()).then(loaded => { if (loaded) shell.playCaptureSaved(); }).catch(error => console.error('Could not refresh saved capture', error));
} });
listen('capture-request', ({ payload }) => {
  if (!detachedCapture.receive(payload)) return;
  if (payload.phase === 'open') {
    const recoveringSubmission = quitting && !installingUpdate && Number.isSafeInteger(payload.quitAttempt) && payload.quitAttempt > 0;
    void invoke('finish_capture', { activate: !storageLocked || recoveringSubmission, restore: false, generation: payload.generation }).catch(console.error);
  }
});
const timers = createTimers({
  root: $("timer-page"),
  getStopPointDefaults: () => settings,
  onCollapse: () => shell.collapse(),
  isVisible: () => !document.hidden && !$("timer-page").hidden && $("shell").dataset.mode === 'expanded' && !document.body.classList.contains('ghost'),
  onChange: () => syncReminders(),
  onIndicator({ running, finished, display }) {
    $("timer-dot").hidden = !running && !finished;
    $("timer-dot").classList.toggle("finished", finished);
    $("timer-tab").setAttribute("aria-label", t(finished ? "timerFinished" : running ? "timerRunning" : "focusPage"));
    shell.updateTimer({ running, finished, display });
    queueMicrotask(() => schedule.updateTimers(timers.snapshot()));
  },
});
const focusNavigation = createFocusNavigation({ timers, control: $('timer-toggle'), showPage: () => workspace.show('timer', false) });
const updater = createUpdater({
  available: !!T, native: nativeUpdater(invoke),
  readEnabled: () => settings.autoCheckUpdates !== false,
  saveEnabled(enabled) {
    const next = { ...settings, autoCheckUpdates: enabled };
    localStorage.setItem(SETTINGS, JSON.stringify(next)); settings = next;
  },
  blocker: updateStorageBlocker,
  activeTimers: () => hasActiveTimers(timers.snapshot()),
  lock(locked) { installingUpdate = locked; refreshStorageLock(); if (!storageLocked) void reload(); },
  prepare: () => waitForUpdateSave({
    prepare: () => prepareUpdateStorage({
      blocker: updateStorageBlocker, flush: () => repository.drainForUpdate(),
      hasPending: () => repository.hasPending(), persistTimers: () => timers.persistForUpdate(),
    }),
    chooseRetry: () => invoke('update_quit_timeout'),
  }),
});
function updateStorageBlocker() {
  const localCapture = quickCapture.snapshot(), separateCapture = detachedCapture.snapshot();
  return updateBlocker({
    capture: { draft: localCapture.draft || separateCapture.draft, pending: localCapture.pending || separateCapture.pending }, protocol: protocol.snapshot(), inputText: parseGroupInput(input).text,
    editorOpen: !!editing || schedule.editing(),
    importing: sources.busy() || (!dataLoaded && blockedTaskMessage !== 'storageSchemaNewer') || inboxImporter.pending() || captures.pending() || dataSync.snapshot().phase === 'syncing' || phoneSync.snapshot().busy || completion.active.size > 0,
  });
}
const login = createLoginPreference({
  invoke, asked: () => !T || settings.launchAtLoginPrompted === true,
  remember() {
    const next = { ...settings, launchAtLoginPrompted: true };
    localStorage.setItem(SETTINGS, JSON.stringify(next));
    settings = next;
  },
});
if (T) attachLoginPrompt({ host: $('shell'), shell, login });
const preferences = createSettings({
  login,
  root: $("settings-page"),
  shortcuts, captureShortcuts: shortcuts.capture, preview: !T, phoneSync, invoke, windowLayer, theme, updater,
  stopPoint: {
    read: () => settings,
    save(value) {
      const next = { ...settings, ...value };
      localStorage.setItem(SETTINGS, JSON.stringify(next));
      settings = next;
      timers.refreshDefaults();
    },
  },
  isHoverEnabled: () => settings.hoverExpand === true,
  onHoverChange(enabled) { settings.hoverExpand = enabled; saveSettings(); },
  getOpacity: () => settings.ghostOpacity,
  onOpacityChange(value) { settings.ghostOpacity = value; applyOpacity(); saveSettings(); },
});
const schedule = createSchedule({
  root: $('schedule-page'), navigation: $('schedule-context'), actionHost: $('card'),
  onAction: taskAction, onPlanAll: planAllToday, onOpenTimer: openTimer,
  onToggleTimer: kind => timers.toggle(kind), onEndTimer: kind => timers.reset(kind),
  onTimer(id, kind) {
    if (kind) timers.toggle(kind);
    else { const result = timers.startTask(id); openTimer(result.kind); }
  },
  onDayChange: () => queueMicrotask(renderDate),
  onSave(id, value) {
    if (!dataLoaded || storageLocked) return false;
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
  { todo: () => input.focus(), schedule: () => schedule.focus(), timer: () => focusNavigation.focus(), protocol: () => protocol.focus(), settings: () => preferences.focus() },
  { onShow: page => { if (page === 'timer') focusNavigation.onShow(); if (page !== 'schedule') schedule.hideTransient(); queueMicrotask(() => { renderDate(); renderReminder(); }); } },
);
function openTimer(kind) { focusNavigation.open(kind); }
$('focus-collapse').addEventListener('click', () => shell.collapse());
function appendImportedTasks(items) {
  // An already-running inbox read can finish after the task library changed.
  if (!dataLoaded || quitting) throw Error('data_not_ready');
  data.items.push(...items);
}
const captures = createCaptureImporter({
  invoke, items: () => data.items, append: appendImportedTasks, persist,
  transact: propose => repository.transact(propose),
  changed: () => render(false), report: issue => phoneSync.setCaptureIssue(issue),
});
const inboxImporter = createLegacyImporter({
  invoke, items: () => data.items, append: appendImportedTasks, persist,
  changed: () => render(false),
});
listen('phone-captures-changed', () => { if (dataLoaded && !storageLocked) void captures.request(); });
function editSchedule(id) { if (dataLoaded) { workspace.show('schedule'); schedule.edit(id); } }

const sources = createSourceController({
  root: $('storage-source'), base: $('workspace-base'), invoke, enabled: !!T && /Mac/.test(navigator.platform),
  ready: () => dataLoaded, locked: () => storageLocked, reload, refresh: refreshStorageStatus,
  submit: item => repository.add(item),
  serializePending: run => repository.replayPending(run),
  recorded: () => void login.recorded(),
});
const repository = createTaskRepository({
  onQueued() {
    if (!storageLocked) void login.recorded();
    if (dataLoaded) taskLifecycle.unavailable('cloud_offline');
    else sources.refreshPending();
  },
  invoke, getData: () => data, setData: value => { data = value; },
  onSaved(committed) {
    render(false);
    if (dataLoaded && !storageLocked) { void login.observe(committed); void phoneSync.sync(); }
  },
  onUnavailable: error => taskLifecycle.unavailable(error),
});
const taskLifecycle = createTaskLifecycle({
  repository, getData: () => data, setData: value => { data = value; },
  readLegacy: () => loadLocal(LEGACY_KEY, null),
  clearLegacy: () => localStorage.removeItem(LEGACY_KEY),
  initializeContext: () => protocol.reload(),
  onWaiting(error) {
    dataLoaded = false;
    storageWaitReason = error;
    phoneSync.setDataReady(false);
    sources.observe(false, error);
    const message = storageBlockMessage(error);
    if (message && message !== blockedTaskMessage) {
      blockedTaskMessage = message;
      data = emptyData();
      if (!reminderDraft) editing = null;
      lastTaskReminders = [];
      completion.cancelAll();
      undo.dismiss();
      schedule.hideTransient();
      if (!schedule.draftText()) schedule.resetEditor();
      render(false);
    }
    refreshStorageStatus();
  },
  onReady(committed) {
    storageWaitReason = undefined;
    void login.observe(committed);
    if (blockedTaskMessage) schedule.refreshDraftSources(data.items);
    blockedTaskMessage = '';
    dataLoaded = true; phoneSync.setDataReady(true); refreshStorageStatus(); render(false);
    sources.observe(true);
    if (!storageLocked) { void importInbox(); void captures.request(); void phoneSync.sync(); }
  },
});
const quickCapture = createQuickCapture({ root: $('quick-capture'), save: item => repository.add(item), ready: () => (dataLoaded || sources.offline()) && !storageLocked,
  blockedMessage: () => blockedTaskMessage, close: options => shell.closeCapture(options) });
const dataSync = createDataSync({
  reload: () => sources.manual(reload), importInbox, importCaptures: () => captures.request(),
  captureIssue: () => phoneSync.snapshot().captureIssue,
  importedCount: () => inboxImporter.importedCount() + captures.importedCount(),
  canSync: () => !storageLocked && !!storageInfo,
});
const syncButton = createSyncButton({
  button: $('data-sync'), status: $('data-sync-status'), sync: dataSync,
  context: () => !T ? 'preview' : storageInfo ? storageInfo.icloud ? 'cloud' : 'local' : null,
});
function refreshStorageStatus() {
  $('workspace-base').classList.toggle('blocked-task-library', !!blockedTaskMessage);
  quickCapture.refresh();
  sources.render();
  renderBlockedDrafts($('storage-drafts'), blockedTaskMessage ? [
    { text: parseGroupInput(input).text ? input.value : '', clear() { input.value = ''; sources.discardDraft(); refreshStorageStatus(); } },
    { text: schedule.draftText(), clear() { schedule.resetEditor(); refreshStorageStatus(); } },
    { text: reminderDraft, clear() { reminderDraft = null; editing = null; refreshStorageStatus(); } },
  ] : []);
  renderStorageStatus({ root: $('storage-status'), pages: [$('todo-page'), $('schedule-page')], input,
    ready: dataLoaded, blockedMessage: blockedTaskMessage, reason: storageWaitReason, pending: repository.hasPending(), translate: t });
  if (sources.offline()) input.disabled = storageLocked;
  input.readOnly = sources.saving();
}
listen('file-changed', event => {
  if (storageLocked) return;
  if (event.payload === 'protocol.json') void protocol.reload();
  else if (event.payload === 'inbox.txt') void importInbox();
  else void reload();
});
window.addEventListener('storage', event => {
  if (T) return;
  if (event.key === 'file:protocol.json') void protocol.reload();
  else if (event.key === 'file:todos.json') void reload();
});

function renderDate() {
  const label = navigationDate(schedule.selectedDay(), getLanguage());
  const all = workspace.basePage() === 'todo';
  $('status-context').hidden = !all;
  $('schedule-context').hidden = all;
  if (!all) statusMenu.close();
  $('view-title').textContent = all ? t('allTasks') : label.key ? t(label.key) : label.date;
  $('date').textContent = all ? '' : label.detail;
}

// ---- Adding ----
input.addEventListener('input', () => { if (!input.value.trim()) sources.discardDraft(); });
$("add").addEventListener("submit", (e) => {
  e.preventDefault();
  if (storageLocked || (!dataLoaded && !sources.offline())) return;
  const parsed = parseGroupInput(input);
  if (!parsed.text) return;
  if (T && /Mac/.test(navigator.platform)) {
    if (sources.saving()) return;
    const draft = input.value;
    void sources.save(newItem(parsed), draft).then(saved => {
      if (saved && input.value === draft) {
        input.value = parsed.tag !== NO_TAG ? `#${parsed.tag} ` : '';
        tab = 'todo'; render(false);
      }
    });
    return;
  }
  data.items.push(newItem(parsed));
  // Keep the "#tag " so several items in a row go to the same group.
  input.value = parsed.tag !== NO_TAG ? `#${parsed.tag} ` : "";
  tab = "todo";
  render();
});

// ---- Changes ----
const find = (id) => data.items.find((x) => x.id === String(id));

function change(id, changes) {
  if (!dataLoaded) return;
  const it = find(id);
  if (!it) return;
  touch(it, changes);
  render();
}
const completion = createCompletion({ find, patch: (...args) => repository.patchIf(...args), render: () => render(false),
  delay: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400 });
const completing = completion.active;
const undo = createUndo({ root: $('undo-toast'), undo: token => repository.patchIf(token.id, token.expected, token.changes) });
const statusMenu = createStatusMenu({ root: $('status-context'), onSelect(status) { tab = status; render(false); } });
function reversibleChange(id, changes, label) {
  const item = find(id);
  if (!item || item.deleted) return;
  const previous = Object.fromEntries(Object.keys(changes).map(key => [key, item[key]]));
  change(id, changes);
  undo.offer({ id, expected: { status: item.status, deleted: item.deleted }, changes: previous }, t(label));
}
function setStatus(id, status) {
  if (status === 'pending' || status === 'cancelled') {
    reversibleChange(id, { status }, status === 'pending' ? 'undoPending' : 'undoCancelled'); return;
  }
  if (status === 'done') completion.complete(id);
  else change(id, { status });
}
const remove = id => reversibleChange(id, { deleted: true }, 'undoDeleted');
function taskAction(id, action) {
  if (!dataLoaded || storageLocked || completing.has(id)) return;
  if (action === 'schedule') editSchedule(id);
  else if (action === 'editReminder' || action === 'remind') { editing = id; reminderDraft = null; render(false); }
  else if (action === 'clearReminder') setReminder(id, null);
  else if (action === 'delete') remove(id);
  else if (action === 'removeSchedule') change(id, { schedule: null });
  else setStatus(id, action);
}
async function planAllToday() {
  if (!dataLoaded || storageLocked) return 0;
  return repository.transact(items => planOverdueToday(items).map(patch => ({ id: patch.id, changes: { schedule: patch.schedule } })));
}
const reminderPopover = createReminderPopover({ host: $('workspace-base'), onClose() { editing = null; reminderDraft = null; render(false); } });
function renderReminder() {
  const item = editing && workspace.basePage() === 'schedule' ? find(editing) : null;
  reminderPopover.update(item && !item.deleted && isActive(item) ? item : null, picker);
}
function setReminder(id, at) {
  if (!dataLoaded) return;
  editing = null;
  reminderDraft = null;
  change(id, { remindAt: at, notified: false });
}

// ---- Reminders: handed to the Rust side, which fires the notifications ----
let lastTaskReminders = [];
const movedChecks = createMovedChecks({check: () => phoneSync.checkMoved(), changed: syncReminders});
const reminderBridge = createReminderBridge({ invoke,
  onError: error => console.error('Reminder schedule could not be updated', error),
});
function syncReminders() {
  if (!remindersReady) return;
  if (dataLoaded && phoneSync.canSchedule()) {
    const active = visible(data).filter(it => isActive(it) && it.remindAt && !it.notified);
    const delegated = it => it.phoneReminderAt === it.remindAt || phoneSync.manages(it);
    movedChecks.track(active.filter(delegated));
    lastTaskReminders = active.filter(it => !delegated(it) || movedChecks.confirmed(it))
      .map(it => ({ id: it.id, text: it.text, at: it.remindAt }));
  }
  const list = [...lastTaskReminders];
  const countdown = timers.reminder();
  if (countdown) list.push(countdown);
  const stopPoint = timers.stopReminder();
  if (stopPoint) list.push(stopPoint);
  void reminderBridge.replace(list);
}

const reminderListener = listen("reminder-accepted", (e) => {
  const receipt = e.payload;
  if (!isReminderReceipt(receipt)) return;
  if (receipt.id.startsWith('stop-point:')) {
    timers.handleStopReminder(receipt.id);
    return;
  }
  if (receipt.id.startsWith('countdown:')) {
    const pending = timers.reminder();
    if (pending?.id === receipt.id && pending.at === receipt.at) timers.handleReminder(receipt.id);
    return;
  }
  const item = taskForReminderReceipt(data.items, receipt);
  if (item) change(item.id, { notified: true });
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
  schedule.updateItems(data.items, completing);
  renderReminder();
  updateBall(items);
  statusMenu.update(items, tab);

  const shown = items.filter((x) => x.status === tab);
  list.innerHTML = "";
  if (blockedTaskMessage) return;
  if (!shown.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = dataLoaded ? t(tab === "todo" ? "emptyTodo" : "empty") : "";
    list.append(empty);
    return;
  }

  for (const [tag, group] of groupByTag(shown)) {
    list.appendChild(createGroupTitle({ tag, input }));

    for (const it of group) {
      list.append(createTodoRow({ item: it, completing: completing.has(it.id), onAction: taskAction }));
      if (editing === it.id) list.appendChild(picker(it));
    }
  }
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
  if (storageLocked) return;
  if (e.defaultPrevented || e.key !== "Escape") return;
  if (statusMenu.close(true)) { e.preventDefault(); return; }
  if (workspace.dismiss()) { e.preventDefault(); return; }
  if (!blockedTaskMessage && schedule.dismiss()) return;
  if (!blockedTaskMessage && editing) { editing = null; render(false); }
  else if (!settings.pinned) shell.collapse();
});

window.addEventListener("focus", () => { if (storageLocked) return; renderDate(); render(false); if (shell.captureActive()) quickCapture.focus(); else workspace.focus(); });
setInterval(() => render(false), 60e3); // refresh "due" highlighting
// The directory watcher handles arrivals; retry a missed or failed capture import here.
setInterval(() => {
  if (!dataLoaded || storageLocked) return;
  void captures.request();
}, 5 * 60e3);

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
  refreshStorageStatus();
  syncButton.refresh();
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
  document.body.dataset.shortcutRecording = String(state.anyRecording || state.pending);
}
shortcuts.subscribe(refreshShortcutHints);
onLanguageChange(applyLanguage);
applyLanguage();

// ---- Start ----
async function initializeStorageInfo() {
  // The storage may need a moment to be ready right after launch.
  let info;
  for (let i = 0; i < 30 && !info; i++) {
    try { info = await invoke("storage_info"); }
    catch (error) {
      if (storageBlockMessage(error) === 'storageDirectoryUnavailable') { taskLifecycle.unavailable(error); return; }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (info) {
    storageInfo = info;
    createReconnectNotice({ root: $('card'), host: $('shell'), document,
      marker: info.mcpReconnectNotice ?? null, currentVersion: appVersion,
      read: () => settings.mcpReconnectNoticeInstallId,
      save(installId) {
        const next = { ...settings, mcpReconnectNoticeInstallId: installId };
        localStorage.setItem(SETTINGS, JSON.stringify(next)); settings = next;
      }, language: getLanguage, subscribeLanguage: onLanguageChange,
    });
    $("date").title = t("storage", { dir: info.dir || t("previewStorage") });
    syncButton.refresh();
  }
}

async function start() {
  // Installer notices must not depend on unrelated sync or shortcut startup.
  void initializeStorageInfo().catch(error => console.error("Storage information initialization failed", error));
  updater.start();
  renderDate();
  applyPin();
  applyOpacity();
  await windowLayer.initialize();
  await shell.ready();
  preferences.initialize();
  await shortcuts.initialize();
  await phoneSync.initialize();
  await reminderListener;
  remindersReady = true;
  syncReminders();

  await taskLifecycle.start();
}
if (T) bindQuitWindow(window, {
  lock(locked) { quitting = locked; refreshStorageLock(); },
  drain() {
    completion.flushPending();
    return Promise.all([sources.settle(), quickCapture.drainForQuit(), repository.drainForQuit(), protocol.drainForQuit()]);
  },
  acknowledge: (attempt, saved) => invoke('finish_quit', { attempt, saved }),
});

start().catch(error => {
  console.error('Startup initialization failed', error);
  void taskLifecycle.start();
});
