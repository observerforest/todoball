# Float Todo

一个住在菜单栏里的待办面板。Mac 和 Windows 通用（Tauri）。

## 怎么用

- **悬浮球**：桌面上的小圆球，显示还剩几条待办；有过期没做的会出现红圈。
  点一下在球旁边打开面板，按住可以拖到任何地方（位置会记住）。
  不想要时，右键菜单栏图标 →“显示 / 隐藏悬浮球”。
- **点菜单栏的 `#` 图标**：在图标下方打开/收起面板。右键图标可以退出。
- **添加**：输入 `#work 写周报` 回车，自动归到 work 组。不写 `#` 就归到“其他”。
- **提醒**：在后面加时间，到点弹出系统通知。
  - `@15:30`、`@9点`、`@9点半`（今天，已经过了就算明天）
  - `@明天9:00`、`@后天 8点`
  - `@20分钟后`、`@2小时后`
  - 已有的待办：鼠标移上去点“提醒”，选日期和时间。过了时间还没做的会标红。
  - 第一次提醒时 Mac 会问要不要允许通知，选允许。用 `npm run dev` 试用时通知可能不弹，打包后的正式 App 才正常。
  - App 要开着（在菜单栏里）才能提醒；关着的时候错过的提醒，下次打开会立刻补发。
- **勾选**：完成。鼠标移到某一条上，右边会出现“搁置 / 取消 / 删除”。
- **图钉**：固定后点别处不会收起，可以拖标题栏把面板挪到任何位置。
- **眼睛**：穿透模式。面板变淡，鼠标能直接点到后面的东西。
  按 **⌥⇧T**（Option+Shift+T）、点悬浮球或点菜单栏图标恢复。变淡的程度由底部滑块决定。
- **Esc**：收起面板（没固定时）。
- 跟随系统的浅色/深色模式。

## 数据和同步

数据存在 iCloud Drive 的“快捷指令”文件夹里：

```
iCloud Drive/快捷指令/FloatTodo/
  todos.json   所有待办（App 和 AI 都读写它）
  inbox.txt    手机上记的新待办，App 看到后会收进来并清空
  待办.txt      给手机看的纯文本列表，App 每次保存时更新
```

- 不需要账号，只要电脑登录了 iCloud、打开了 iCloud Drive。
- 两台电脑同时改也不会互相覆盖：每条待办分别比较，谁改得晚用谁的。
- 找不到 iCloud Drive 时会存在本机，面板日期旁边会显示“仅本机”。鼠标悬停在日期上能看到数据的实际位置。
- 从旧版本升级：第一次打开时会自动把旧数据搬进文件。

## 手机：两个快捷指令

名字特意避开了“待办”“提醒”，免得 Siri 把它们交给系统的“提醒事项”。

### 浮签记一条

在 iPhone 的“快捷指令”App 里新建快捷指令，命名为 **浮签记一条**，依次添加这些操作：

1. **要求输入**（Ask for Input）：类型选“文本”，提示写“记什么？”
2. **格式化日期**（Format Date）：日期选“当前日期”，日期格式选 **ISO 8601**，并打开“包括时间”。
3. **文本**（Text）：先插入变量“格式化的日期”，打一个空格，再插入变量“提供的输入”。
4. **追加到文本文件**（Append to Text File）：追加的内容选上一步的“文本”，文件路径填 `FloatTodo/inbox.txt`，打开“新建行”。

用法：对 Siri 说“浮签记一条”，再说内容。写法和电脑上一样，比如“#life 交房租 @明天9点”。
第 2、3 步把手机上的时间也记下来了，所以晚上记的“明天 9 点”，就算电脑第二天才收到，也不会算错日子。

### 浮签看看

新建快捷指令，命名为 **浮签看看**：

1. **获取文件**（Get File from Folder）：关掉“显示文档选择器”，路径填 `FloatTodo/待办.txt`。
2. **快速查看**（Quick Look）。

### 需要知道的

- 手机上的新待办，要等电脑上的 App 开着、而且 iCloud 同步过来之后才会出现，一般几秒到一两分钟。
- “浮签看看”显示的是电脑上次保存时的列表。
- 这一版在手机上只能记和看；完成、删除等操作需要在电脑上做，或者让 AI 帮你做。

## 让 AI 帮忙记：MCP

`mcp/` 文件夹里是一个 MCP 服务，提供 4 个工具：查看、添加、修改（包括完成和设提醒）、删除。
它读写的也是同一个 `todos.json`，所以菜单栏面板几秒内就会刷新，手机上也能看到。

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

## 在 Mac 上跑起来（第一次大约 15 分钟）

打开“终端”，依次运行：

```bash
# 1. 苹果的命令行开发工具（弹窗点“安装”）
xcode-select --install

# 2. Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"

# 3. Node.js：到 https://nodejs.org 下载 LTS 版安装

# 4. 进入这个文件夹（先把它放到你的用户文件夹下）
cd ~/float-todo
npm install

# 先试用（第一次编译要几分钟）
npm run dev

# 满意后打包成正式 App
npm run build
```

打包好的 App 在 `src-tauri/target/release/bundle/macos/Float Todo.app`，拖进“应用程序”文件夹即可。
想开机自动启动：系统设置 → 通用 → 登录项 → 加上它。

## 不想装环境：用 GitHub 自动打包

把整个文件夹传到一个 GitHub 仓库，进 Actions → build → Run workflow，
十来分钟后在这次运行的 Artifacts 里下载 Mac 的 `.dmg` 和 Windows 的 `.exe`。

这样打出来的 App 没有苹果签名，Mac 第一次打开可能提示“已损坏”，在终端运行一次：

```bash
xattr -cr "/Applications/Float Todo.app"
```

## 文件在哪

- `src/`：界面（HTML / CSS / JS），想改样子、改文字都在这里
- `src/core.js`：数据格式、合并、`#标签 @时间` 的解析（App 和 MCP 共用）
- `mcp/server.mjs`：MCP 服务
- `src-tauri/src/lib.rs`：菜单栏图标、置顶、穿透、快捷键、提醒
- `src-tauri/src/storage.rs`：iCloud 文件读写和变化监测
- `src-tauri/tauri.conf.json`：窗口大小等设置
