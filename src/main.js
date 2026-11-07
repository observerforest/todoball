import {
  emptyData, normalize, merge, newItem, touch, parse, parseInbox,
  visible, isActive, groupByTag, formatWhen, viewText,
} from "./core.js";

// ---- Tauri bridge ----
// Opened in a normal browser (for previewing), files are faked with localStorage.
const T = window.__TAURI__;
const fakeFiles = {
  storage_info: () => ({ dir: "（浏览器预览）", icloud: false }),
  read_text: ({ name }) => localStorage.getItem("file:" + name),
  write_data: ({ json, view }) => {
    localStorage.setItem("file:todos.json", json);
    localStorage.setItem("file:待办.txt", view);
  },
  consume_inbox: () => localStorage.removeItem("file:inbox.txt"),
};
const invoke = (cmd, args) =>
  T ? T.core.invoke(cmd, args) : Promise.resolve(fakeFiles[cmd]?.(args));
const listen = (ev, fn) => (T ? T.event.listen(ev, fn) : Promise.resolve());

// ---- State ----
const LEGACY_KEY = "floattodo.items.v1"; // where v0.1 kept items, before the iCloud file
const SETTINGS = "floattodo.settings.v1"; // per-computer settings stay local

let data = emptyData();
let settings = Object.assign({ pinned: false, ghostOpacity: 35 }, loadLocal(SETTINGS, {}));
let tab = "todo";
let editing = null; // id of the item whose reminder picker is open

function loadLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const saveSettings = () => localStorage.setItem(SETTINGS, JSON.stringify(settings));

// ---- File sync ----
async function readDisk() {
  const txt = await invoke("read_text", { name: "todos.json" });
  if (!txt) return emptyData();
  try { return normalize(JSON.parse(txt)); }
  catch { return emptyData(); } // half-synced file: ignore this round, next change re-reads
}

// Writes are queued so two saves never overlap. Each save re-reads the file and merges,
// so changes made meanwhile by the MCP server or another computer are kept.
let writing = Promise.resolve();
function persist() {
  writing = writing.then(async () => {
    data = merge(await readDisk(), data);
    await invoke("write_data", { json: JSON.stringify(data, null, 1), view: viewText(data) });
  }).catch((e) => console.error("save failed", e));
  return writing;
}

// todos.json changed on disk (MCP, other computer): merge it in.
async function reload() {
  data = merge(data, await readDisk());
  render(false);
}

// Lines added on the phone: turn them into items, then remove them from the inbox.
let importing = false;
async function importInbox() {
  if (importing) return;
  importing = true;
  try {
    const content = await invoke("read_text", { name: "inbox.txt" });
    if (!content || !content.trim()) return;
    for (const e of parseInbox(content)) data.items.push(newItem(e, e.createdAt));
    await persist();
    await invoke("consume_inbox", { processed: content });
    render(false);
  } finally {
    importing = false;
  }
}

listen("file-changed", (e) => (e.payload === "inbox.txt" ? importInbox() : reload()));

// ---- Elements ----
const $ = (id) => document.getElementById(id);
const list = $("list"), input = $("input"), pinBtn = $("pin"), ghostBtn = $("ghost");
const opacity = $("opacity"), opacityVal = $("opacity-val");

function renderDate() {
  $("date").textContent = new Date().toLocaleDateString("zh-CN", {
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
  change(id, { remindAt: at, notified: false });
}

// Hover buttons shown on each item, per tab. "remind" opens the time picker.
const ACTIONS = {
  todo: [["提醒", "remind"], ["搁置", "pending"], ["取消", "cancelled"], ["删除", null]],
  pending: [["提醒", "remind"], ["移回", "todo"], ["取消", "cancelled"], ["删除", null]],
  done: [["删除", null]],
  cancelled: [["移回", "todo"], ["删除", null]],
};

// ---- Reminders: handed to the Rust side, which fires the notifications ----
function syncReminders() {
  const list = visible(data)
    .filter((it) => isActive(it) && it.remindAt && !it.notified)
    .map((it) => ({ id: it.id, text: it.text, at: it.remindAt }));
  invoke("set_reminders", { list });
}

listen("reminder-fired", (e) => change(e.payload, { notified: true }));

const pad = (n) => String(n).padStart(2, "0");
function toLocalInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function picker(it) {
  const box = document.createElement("div");
  box.className = "picker";
  const dt = document.createElement("input");
  dt.type = "datetime-local";
  const next = new Date(); next.setHours(next.getHours() + 1, 0, 0, 0);
  dt.value = toLocalInput(it.remindAt || next.getTime());
  const ok = document.createElement("button");
  ok.textContent = "确定";
  ok.onclick = () => dt.value && setReminder(it.id, new Date(dt.value).getTime());
  const clear = document.createElement("button");
  clear.textContent = it.remindAt ? "清除" : "算了";
  clear.onclick = () => (it.remindAt ? setReminder(it.id, null) : ((editing = null), render(false)));
  box.append(dt, ok, clear);
  setTimeout(() => dt.focus());
  return box;
}

// ---- Floating ball: tell it how many todos are left and whether any are overdue ----
let ballState = { count: 0, due: false };
function updateBall(items) {
  const now = Date.now();
  ballState = {
    count: items.filter((it) => it.status === "todo").length,
    due: items.some((it) => isActive(it) && it.remindAt && it.remindAt <= now),
  };
  if (T) T.event.emit("ball-count", ballState);
}
listen("ball-ready", () => T.event.emit("ball-count", ballState));

// ---- Rendering ----
// save=false when only redrawing (e.g. after loading from disk).
function render(save = true) {
  if (save) persist();
  syncReminders();

  const items = visible(data);
  updateBall(items);
  for (const b of document.querySelectorAll("#tabs button")) {
    const n = items.filter((x) => x.status === b.dataset.status).length;
    b.classList.toggle("active", b.dataset.status === tab);
    b.querySelector("span").textContent = n || "";
  }

  const shown = items.filter((x) => x.status === tab);
  list.innerHTML = "";
  if (!shown.length) {
    list.innerHTML = `<div class="empty">${tab === "todo" ? "没有待办了" : "这里是空的"}</div>`;
    return;
  }

  for (const [tag, group] of groupByTag(shown)) {
    const title = document.createElement("div");
    title.className = "group-title";
    title.textContent = tag;
    list.appendChild(title);

    for (const it of group) {
      const row = document.createElement("div");
      row.className = `item ${it.status}`;

      const check = document.createElement("button");
      check.className = "check";
      check.title = isActive(it) ? "完成" : "移回待办";
      check.onclick = () => setStatus(it.id, isActive(it) ? "done" : "todo");

      const text = document.createElement("div");
      text.className = "text";
      text.textContent = it.text;
      if (it.remindAt && isActive(it)) {
        const when = document.createElement("span");
        when.className = "when" + (it.remindAt <= Date.now() ? " due" : "");
        when.textContent = "⏰ " + formatWhen(it.remindAt);
        text.appendChild(when);
      }

      const actions = document.createElement("div");
      actions.className = "actions";
      for (const [label, to] of ACTIONS[it.status]) {
        const b = document.createElement("button");
        b.textContent = label;
        b.onclick = () => {
          if (to === "remind") { editing = it.id; render(false); }
          else if (to) setStatus(it.id, to);
          else remove(it.id);
        };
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
  invoke("set_pinned", { pinned: settings.pinned });
}
pinBtn.addEventListener("click", () => {
  settings.pinned = !settings.pinned;
  applyPin();
  saveSettings();
});

// ---- Ghost ----
const applyGhost = (on) => document.body.classList.toggle("ghost", on);
ghostBtn.addEventListener("click", () => {
  applyGhost(true);
  invoke("set_ghost", { ghost: true });
});
listen("ghost-changed", (e) => applyGhost(e.payload));

function applyOpacity() {
  opacity.value = settings.ghostOpacity;
  opacityVal.textContent = settings.ghostOpacity + "%";
  document.documentElement.style.setProperty("--ghost-opacity", settings.ghostOpacity / 100);
}
opacity.addEventListener("input", () => {
  settings.ghostOpacity = Number(opacity.value);
  applyOpacity();
  saveSettings();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (editing) { editing = null; render(false); }
  else if (!settings.pinned) invoke("hide");
});

window.addEventListener("focus", () => { renderDate(); render(false); input.focus(); });
setInterval(() => render(false), 60e3); // refresh "due" highlighting

// ---- Start ----
async function start() {
  renderDate();
  applyPin();
  applyOpacity();

  // The storage may need a moment to be ready right after launch.
  let info;
  for (let i = 0; i < 30 && !info; i++) {
    try { info = await invoke("storage_info"); }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  if (info) {
    $("date").title = "数据位置：" + info.dir;
    $("local-only").hidden = info.icloud;
  }

  data = await readDisk();

  // One-time move of items saved by v0.1 (inside the app) into the file.
  const legacy = loadLocal(LEGACY_KEY, null);
  if (Array.isArray(legacy) && legacy.length) {
    data = merge(data, { items: legacy });
    await persist();
    localStorage.removeItem(LEGACY_KEY);
  }

  render(false);
  await importInbox();
}
start();
