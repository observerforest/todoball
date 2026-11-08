# 连接支持 MCP 的 AI 客户端

[返回首页](../README.md)

这是可选的本地集成，不是 Float Todo 内置的 AI 自动排程，也不是全天在线的手机服务。

## 准备

需要 Node.js 20 或更高版本，以及支持本地 MCP 服务的客户端。请把完整项目放在固定目录；服务会导入 `src/core.js`，不能只复制 `mcp/` 文件夹。使用日程功能时，桌面端与 MCP 所在项目都应升级到 0.2.0 或更高版本，避免旧版写回丢失日程字段。

`mcp/` 文件夹里是一个 MCP 服务，提供 6 个工具：查看、添加、修改（包括完成和设提醒）、删除待办，以及读取协议、更新个人约定。
与桌面 App 指向同一数据目录时，它读写同一个 `todos.json`，桌面会在下次检查文件时更新。手机查看仍需要 iCloud 和 [手动配置的快捷指令](iphone.md)。

**先装依赖**（只需一次）：

```bash
cd ~/float-todo/mcp
npm install
```

**接到 Claude 桌面版**：设置 → 开发者 → 编辑配置，打开 `claude_desktop_config.json`，加上：

```json
{
  "mcpServers": {
    "float-todo": {
      "command": "node",
      "args": ["/Users/你的用户名/float-todo/mcp/server.mjs"]
    }
  }
}
```

把路径换成你电脑上的实际位置（在终端里把 `server.mjs` 拖进去就能看到完整路径），然后重启 Claude。
如果提示找不到 node，在终端运行 `which node`，把 `"node"` 换成它显示的完整路径。

**接到 Claude Code**：

```bash
claude mcp add float-todo -- node ~/float-todo/mcp/server.mjs
```

之后就可以直接说：“帮我记一下周一下午三点前交周报，提前提醒我”“我今天还有什么没做”“把买咖啡豆标成完成”。

> 建议把整个 `float-todo` 文件夹放在 `~/float-todo`（你的用户文件夹下），不要一直放在“下载”里，因为配置里写的是固定路径。

## 能做什么

- 查看、添加、修改、完成和删除待办，设置或清除提醒。
- 读写与桌面相同的事项数据；当前工具未提供日程编辑参数。
- MCP 服务需要运行在连接它的电脑上。电脑关机时，该本地服务不可用。
- 没找到 iCloud 时会使用本机数据目录；可用 `FLOAT_TODO_DIR` 明确指定目录，确保服务与桌面指向同一位置。

## 协议读写（0.3.0 起）

更新桌面 App 和 MCP 项目后，重启 MCP 客户端，让它重新发现工具。协议与待办使用同一数据目录，但分别保存在 `protocol.json` 和 `todos.json` 中。

| 工具 | 用途 |
| --- | --- |
| `read_protocol` | 返回内置说明、个人约定原文、完整协议和当前 `revision`；`language` 可选 `zh` / `en`，不翻译个人约定 |
| `write_protocol` | 只更新个人约定；提供完整 `personal_notes`，并将刚读取的 `revision` 传入 `expected_revision`，不修改内置说明或待办 |

首次没有保存过约定时，读取返回 `revision: null`。之后每次成功写入会生成新版本。先读取，再把返回的 `revision` 原样传给写入工具的 `expected_revision`：

```json
{
  "personal_notes": "上午优先安排需要专注的事；重叠安排先讨论能否并行。",
  "expected_revision": null
}
```

上例仅适用于首次读取确认为 `null` 的情况。`personal_notes` 是完整替换文本，最多 16000 个字符；空字符串清空约定。Agent 应保留用户本次没有要求修改的部分。

版本不一致时返回 `protocol_conflict`，不会覆盖新内容；需重读并合并用户要改的部分。读取失败、内容损坏或 iCloud 占位文件尚未下载时，也不会当成空约定覆盖。桌面会保留编辑草稿并提供冲突处理入口。

同一电脑的写入使用共享本机锁；确认原写入进程已经退出时可以恢复。锁位置不依赖客户端的临时目录设置。跨电脑的 iCloud 同步仍是文件同步，不提供同时离线编辑时的事务保证。

服务在连接说明中提示 Agent 先读协议，但客户端是否使用该说明取决于其实现。可在新对话开始时说：“先读取 Float Todo 协议，再帮我处理待办。”
