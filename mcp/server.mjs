#!/usr/bin/env node
// Float Todo MCP server: lets an AI assistant read and change your todos.
// It edits the same todos.json the menu bar app uses; the app picks up changes within seconds.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { registerProtocolTools } from './protocol-tools.mjs';
import {
  emptyData, normalize, merge, newItem, touch, visible, isActive,
  viewText, formatLocal, STATUSES,
} from "../src/core.js";

// ---- Where the data lives (same rules as the app) ----
function dataDir() {
  if (process.env.FLOAT_TODO_DIR) return process.env.FLOAT_TODO_DIR;
  const home = os.homedir();
  const icloud =
    process.platform === "darwin"
      ? [path.join(home, "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")]
      : process.platform === "win32"
        ? [path.join(home, "iCloudDrive/iCloud~is~workflow~my~workflows"), path.join(home, "iCloudDrive/Shortcuts")]
        : [];
  const found = icloud.find((p) => fs.existsSync(p));
  if (found) return path.join(found, "FloatTodo");
  const appData =
    process.platform === "darwin"
      ? path.join(home, "Library/Application Support")
      : process.platform === "win32"
        ? process.env.APPDATA || path.join(home, "AppData/Roaming")
        : process.env.XDG_DATA_HOME || path.join(home, ".local/share");
  return path.join(appData, "com.floattodo.app", "FloatTodo");
}

const DIR = dataDir();
const DATA = path.join(DIR, "todos.json");
const VIEW = path.join(DIR, "待办.txt");

function read() {
  try { return normalize(JSON.parse(fs.readFileSync(DATA, "utf8"))); }
  catch (e) {
    if (e.code === "ENOENT") return emptyData();
    throw new Error(`读不了 ${DATA}：${e.message}`);
  }
}

function writeAtomic(file, content) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.mcp.tmp`);
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

/** Read the latest file, apply `fn`, merge with anything written meanwhile, save. */
function update(fn) {
  fs.mkdirSync(DIR, { recursive: true });
  const data = read();
  const result = fn(data);
  const merged = merge(read(), data);
  writeAtomic(DATA, JSON.stringify(merged, null, 1));
  writeAtomic(VIEW, viewText(merged));
  return result;
}

// ---- Formatting for the assistant ----
const STATUS_ZH = { todo: "待办", pending: "搁置", done: "完成", cancelled: "取消" };

function describe(it) {
  const when = it.remindAt ? ` ⏰${formatLocal(it.remindAt)}${it.notified ? "（已提醒）" : ""}` : "";
  return `[${it.id}] ${STATUS_ZH[it.status]} #${it.tag} ${it.text}${when}`;
}

const nowLine = () => `现在是 ${formatLocal(Date.now())}（${Intl.DateTimeFormat().resolvedOptions().timeZone}）`;
const text = (s) => ({ content: [{ type: "text", text: s }] });

function parseTime(s) {
  if (s == null) return null;
  const ms = Date.parse(String(s).trim().replace(" ", "T"));
  if (Number.isNaN(ms)) throw new Error(`看不懂的时间：${s}。请用 2026-11-08T15:00 这种格式（本地时间）。`);
  return ms;
}

function findItem(data, id) {
  const it = data.items.find((x) => x.id === id && !x.deleted);
  if (!it) throw new Error(`没有 id 为 ${id} 的待办。先用 list_todos 查一下。`);
  return it;
}

// ---- Server ----
const server = new McpServer({ name: "float-todo", version: "0.3.0" }, {
  instructions: 'Start by calling read_protocol for the Float Todo app instructions and the user’s current personal conventions. Use write_protocol only when the user asks to update those conventions, passing the revision from a fresh read. Then use list_todos for the current tasks and local time.',
});
registerProtocolTools(server, DIR);

server.registerTool(
  "list_todos",
  {
    title: "查看待办",
    description:
      "列出用户的待办（浮签 Float Todo）。默认只列出待办和搁置中的。每条前面方括号里是 id，修改时要用。也会告诉你现在的本地时间。",
    inputSchema: {
      status: z
        .enum(["active", "all", ...STATUSES])
        .optional()
        .describe("active = 待办+搁置（默认）；all = 全部；或 todo / pending / done / cancelled"),
    },
  },
  async ({ status = "active" }) => {
    const items = visible(read()).filter((it) =>
      status === "all" ? true : status === "active" ? isActive(it) : it.status === status,
    );
    const body = items.length ? items.map(describe).join("\n") : "（没有）";
    return text(`${nowLine()}\n数据文件：${DATA}\n\n${body}`);
  },
);

server.registerTool(
  "add_todo",
  {
    title: "添加待办",
    description:
      "给用户添加一条待办。tag 是分组（如 work、life），可不填。remind_at 是提醒时间，用本地时间 ISO 格式，如 2026-11-08T15:00；需要相对时间时先用 list_todos 看现在几点。",
    inputSchema: {
      text: z.string().min(1).describe("待办内容，简短，不要带 # 或 @"),
      tag: z.string().optional().describe("分组名，不带 #"),
      remind_at: z.string().optional().describe("提醒时间，本地时间，如 2026-11-08T15:00"),
    },
  },
  async ({ text: t, tag, remind_at }) => {
    const remindAt = parseTime(remind_at);
    const it = update((data) => {
      const item = newItem({ text: t, tag, remindAt });
      data.items.push(item);
      return item;
    });
    return text(`已添加：${describe(it)}`);
  },
);

server.registerTool(
  "update_todo",
  {
    title: "修改待办",
    description:
      "修改一条待办：改内容、分组、状态（todo 待办 / pending 搁置 / done 完成 / cancelled 取消）或提醒时间。remind_at 传 null 表示取消提醒。只传要改的字段。",
    inputSchema: {
      id: z.string().describe("list_todos 里方括号中的 id"),
      text: z.string().min(1).optional(),
      tag: z.string().optional(),
      status: z.enum(STATUSES).optional(),
      remind_at: z.string().nullable().optional().describe("新的提醒时间，本地时间；null 取消提醒"),
    },
  },
  async ({ id, text: t, tag, status, remind_at }) => {
    const changes = {};
    if (t !== undefined) changes.text = t.trim();
    if (tag !== undefined) changes.tag = tag.replace(/^#/, "").trim() || "其他";
    if (status !== undefined) changes.status = status;
    if (remind_at !== undefined) Object.assign(changes, { remindAt: parseTime(remind_at), notified: false });
    const it = update((data) => touch(findItem(data, id), changes));
    return text(`已更新：${describe(it)}`);
  },
);

server.registerTool(
  "delete_todo",
  {
    title: "删除待办",
    description: "彻底删除一条待办。如果只是做完了，用 update_todo 把状态改成 done 更合适。",
    inputSchema: { id: z.string() },
  },
  async ({ id }) => {
    const it = update((data) => touch(findItem(data, id), { deleted: true }));
    return text(`已删除：${it.text}`);
  },
);

await server.connect(new StdioServerTransport());
