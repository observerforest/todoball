# 连接支持 MCP 的 AI 客户端

[返回首页](../README.md)

0.4.1 起，桌面安装包包含独立的 Rust 原生 MCP 程序，不再附带或依赖 Node。用户无需安装 Node、下载源码或安装依赖；客户端需支持本地 stdio MCP。

## 第一次连接

1. 将 TodoBall 安装到固定位置并打开。在“协议”页签确认“**MCP 已内置**”。
2. 点击“**复制接入说明**”，交给目标 Agent，请它为当前客户端配置连接。复制内容已包含本机原生程序路径和桌面数据目录，客户端直接运行该程序。
3. 连接后先调用 `read_protocol`，再用 `list_todos` 核对数据目录与事项。验证只读，不需要创建或删除真实事项。

只合并客户端中的 `todoball` 配置，保留其他服务；同名项指向不同目录时先确认。复制说明不会自动修改其他客户端。后续通过 `read_protocol` 检查协议版本，不用重复发送接入说明。

从旧名 Float Todo 更新到 TodoBall 时，应用安装路径、数据目录和 MCP 服务键一并更新。请在新版协议页重新复制配置，连接 `todoball` 并停用旧连接。旧数据不会自动迁移，新服务与桌面统一使用 `TodoBall` 目录。

如果内置文件不完整，复制按钮会停用并提示重新安装。请勿让 Agent 克隆项目来代替安装。移动或重装 App 后重新复制配置；浏览器中的“复制示例说明”含占位符，不能用于连接。

MCP 由目标客户端启动，随客户端断开而退出，不注册系统服务，也不开放网络端口。桌面 App 关闭后，客户端仍可读写事项；桌面通知与传递到苹果提醒事项需要桌面 App 运行。电脑关机后本地 MCP 不可用。

## 能做什么

- 查看、添加、修改、完成和删除待办，设置或清除提醒。
- 读写与桌面相同的事项数据；当前工具未提供日程编辑参数。
- MCP 服务需要运行在连接它的电脑上。电脑关机时，该本地服务不可用。
- 没找到 iCloud 时会使用本机数据目录；可用 `TODOBALL_DIR` 明确指定目录，确保服务与桌面指向同一位置。

### 数据目录与应用身份

应用标识为 `com.threavity.todoball`。未使用 iCloud 或自定义目录时，桌面与 MCP 都使用：

- macOS：`~/Library/Application Support/com.threavity.todoball/TodoBall`
- Windows 默认目录：`~\AppData\Roaming\com.threavity.todoball\TodoBall`。若重定向了 `%APPDATA%`，以实际目录为准。
- Linux MCP：`$XDG_DATA_HOME/com.threavity.todoball/TodoBall`；未设置时从 `~/.local/share` 开始。

iCloud 的 `TodoBall` 文件夹与 `TODOBALL_DIR` 指定的目录不受应用标识变化影响。此前使用本机目录的用户，请先退出旧版并备份数据，再将数据文件复制到新目录；新版不会自动迁移或删除旧目录。

更换应用标识后，请在新版“协议”页重新复制接入说明并重载客户端连接，尤其要更新配置中的 `TODOBALL_DIR`。即使清单是空的，`list_todos` 也会显示当前的 `todos.json` 路径。工具结果和错误用 `~` 表示当前用户的主目录。例如，Mac 的 iCloud 清单显示为 `~/Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/TodoBall/todos.json`。核对时把 `~` 对应到本机主目录，再与配置比较。主目录外的自选位置显示实际路径。

### 提醒时间

`remind_at` 可传本地日期时间（如 `2030-01-02T09:45`），也可带明确时区偏移（如 `2030-01-02T09:45:00+08:00`）。明确填写的时间保持不变。

只传日期（如 `2030-01-02`）时，保留该日期，使用操作当下的本地时、分、秒，毫秒归零。例如当前本地时间是 14:31:09，就设为该日 14:31:09；不会设成零点。本地时区按目标日期计算；夏令时造成该时刻不存在时返回错误，时刻重复时取较早的一次。此规则在原生 MCP 与旧 JavaScript 参照实现中一致。

## 协议读写（0.3.0 起）

协议与待办使用同一数据目录，但分别保存在 `protocol.json` 和 `todos.json` 中。重新配置 MCP 后请重载连接，让客户端发现当前工具。

| 工具 | 用途 |
| --- | --- |
| `read_protocol` | 默认返回全文、`content_version` 和当前 `revision`；可传 `known_content_version` 检查变化。`language` 可选 `zh` / `en`，不翻译个人约定 |
| `write_protocol` | 只更新个人约定；提供完整 `personal_notes`，并将刚读取的 `revision` 传入 `expected_revision`，不修改内置说明或待办 |

每次读写待办前，Agent 应调用 `read_protocol` 检查规则：

- 首次读取或已忘记正文：不传 `known_content_version`，返回全文及 `unchanged: false`。
- 仍记得完整内容：将那次返回的 `content_version` 原样作为 `known_content_version` 传入。匹配时返回 `unchanged: true`、当前内容版本和最新的 `revision` / `updated_at`，省略正文；这不表示个人约定被清空。
- 版本不匹配：同一次调用直接返回最新全文、新内容版本及 `unchanged: false`，无需再调用一次获取全文。

内容版本根据工具返回的内置说明、个人约定、自动收集规则及语言计算，不写入数据文件。它与应用版本、固定的数据格式版本 `protocol_version`、保存约定使用的 `revision` 不同。仅保存时间或 `revision` 改变、内容没变时，仍可省略全文。旧客户端不传新参数时，继续返回完整内容，无需修改连接配置。

Before each task read or write, call `read_protocol`. Pass `known_content_version` only when you still remember the corresponding complete contents. A match returns `unchanged: true` and current version/write metadata without the body; a mismatch returns the full protocol immediately with `unchanged: false`. On first use or after forgetting the contents, omit the parameter. Content versions cover the displayed rules and personal notes, the automatic-collection rule and language; they are computed on read and are separate from write revisions. Existing clients that omit the parameter still receive the full protocol.

首次没有保存过约定时，读取返回 `revision: null`。之后每次成功写入会生成新保存版本。修改约定前，不传 `known_content_version` 完整重读，再把返回的 `revision`（不是 `content_version`）原样传给写入工具的 `expected_revision`：

```json
{
  "personal_notes": "上午优先安排需要专注的事；重叠安排先讨论能否并行。",
  "expected_revision": null
}
```

上例仅适用于首次读取确认为 `null` 的情况。`personal_notes` 是完整替换文本，最多 8000 个字符；空字符串清空约定。Agent 应保留用户本次没有要求修改的部分。旧版超过 8000 字符的约定仍可完整读取，需缩短后再保存，不会自动截断。

版本不一致时返回 `protocol_conflict`，不会覆盖新内容；需重读并合并用户要改的部分。读取失败、内容损坏或 iCloud 占位文件尚未下载时，也不会当成空约定覆盖。桌面会保留编辑草稿并提供冲突处理入口。

同一电脑的写入使用共享本机锁；确认原写入进程已经退出时可以恢复。锁位置不依赖客户端的临时目录设置。跨电脑的 iCloud 同步仍是文件同步，不提供同时离线编辑时的事务保证。

服务在连接说明中提示 Agent 检查协议，但是否遵守取决于客户端和 Agent；没有新增对待办工具的强制拦截，也无法替 Agent 判断是否仍记得正文。读取失败时不能当成“未变化”。可在新对话开始时说：“先读取 TodoBall 协议，再帮我处理待办。”

## 开发与兼容性验证

原生实现位于 `mcp/native/`；旧 JavaScript 服务仅保留作兼容性参照，不进入安装包。构建与验证步骤见 [开发文档](development.md)。
