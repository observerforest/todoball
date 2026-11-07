# 连接支持 MCP 的 AI 客户端

[返回首页](../README.md)

这是可选的本地集成，不是 Float Todo 内置的 AI 自动排程，也不是全天在线的手机服务。

## 准备

需要 Node.js 20 或更高版本，以及支持本地 MCP 服务的客户端。请把完整项目放在固定目录；服务会导入 `src/core.js`，不能只复制 `mcp/` 文件夹。使用日程功能时，桌面端与 MCP 所在项目都应升级到 0.2.0 或更高版本，避免旧版写回丢失日程字段。

`mcp/` 文件夹里是一个 MCP 服务，提供 4 个工具：查看、添加、修改（包括完成和设提醒）、删除。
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
