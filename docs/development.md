# 本地预览与开发

[返回首页](../README.md)

## 浏览器预览：无需反复安装

需要 Node.js。在仓库根目录运行：

```bash
npm run preview
```

打开 <http://127.0.0.1:4387/>。修改源码后刷新即可检查清单、日程、计时、协议、设置和球与卡片的交互。

预览只使用当前浏览器的本地存储，不读写桌面或 iCloud 数据。苹果提醒事项连接在预览中不可用，手机快捷指令文件可下载。系统通知、全局快捷键、真实鼠标穿透与原生窗口行为需要在桌面版验证；浏览器内的快捷键只对当前页面生效。

## 桌面开发模式

准备 Node.js、Rust 和当前平台的开发工具，参阅 [Tauri 环境准备](https://v2.tauri.app/start/prerequisites/)。在仓库根目录运行：

```bash
npm ci
npm ci --prefix mcp --ignore-scripts
npm run dev
```

开发模式会直接编译并启动 App，无需制作安装包。验证系统通知时仍需使用正式打包的应用，开发环境、系统权限与通知设置可能影响结果。

测试时可以隔离待办文件：

```bash
FLOAT_TODO_DIR="$PWD/.dev-data" npm run dev
```

该变量隔离数据文件；苹果提醒事项联动配置按真实数据目录分别保存，测试目录需要单独选择清单并启用，不会继承正式数据目录的同步授权配置。窗口位置、语言和固定等偏好仍使用 App 的本机配置。不要在测试目录授权同步到个人真实提醒清单。

## 检查

```bash
npm test
npm ci --prefix mcp --ignore-scripts
npm test --prefix mcp
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
python3 -m unittest discover -s scripts/shortcuts -p 'test_*.py'
```

JavaScript 测试覆盖协议读写、版本冲突与草稿保留、日程布局与数据、提醒默认时间、计时状态、悬浮球、语言、快捷键以及窗口生命周期。项目目前没有单独的 TypeScript 类型检查命令。自动测试不能替代原生通知、系统权限和跨设备同步验收。

手机导入测试覆盖稳定编号去重、保存失败不确认、迟到和损坏记录、暂停时的提醒归属、原生接口异常。Rust 库测试使用临时目录验证独立捕获文件与确认恢复；Mac 的 `bash scripts/test-apple-reminders.sh` 用内存替身执行真实协调逻辑，不访问个人提醒事项。手机提醒实际验收见 [iPhone 记录与提醒](iphone.md)。

快捷指令源定义、生成和签名校验说明见 [mobile/shortcuts](../mobile/shortcuts/README.md)。重新签名会把通用工作流定义上传给 Apple 校验，不能加入账户、联系人、个人事项或书签；不应在普通测试中自动重新签名。

## 打包

```bash
npm ci --prefix mcp --ignore-scripts
npm run build
```

构建产物位于 `src-tauri/target/release/bundle/`；指定目标架构时，位于 `src-tauri/target/<target>/release/bundle/`。

仓库的 [build 工作流](../.github/workflows/build.yml) 在推送到 `main` 或手动触发时构建 macOS 通用包与 Windows 安装包。完成后从该次运行的 Artifacts 下载；当前工作流不自动发布 GitHub Release，也未配置应用签名或 macOS 公证。

## 模块入口

| 目录或文件 | 职责 |
| --- | --- |
| `src/core.js` | 事项数据、合并与输入解析，桌面和 MCP 共用 |
| `src/protocol/` | 内置协作说明、个人约定编辑与复制 |
| `mcp/protocol-*.mjs` | 协议 MCP 工具、文件存储与本机写入互斥 |
| `src/schedule/` | 日程编辑、重叠布局与时间轴 |
| `src/todo/` | 待办操作、提醒编辑与默认时间 |
| `src/phone/` | 手机捕获导入、苹果同步协调、设置和已签名快捷指令 |
| `src-tauri/src/apple_reminders/` | EventKit 接入、单向协调策略与本机配置 |
| `src-tauri/src/phone_captures.rs` | 独立手机记录文件、确认与恢复 |
| `src/timer/` | 正计时、倒计时和事项关联 |
| `src/shell/` | 悬浮球、展开收起、拖动、穿透自适应与预览 |
| `src/settings/`、`src/shortcut/`、`src/i18n/` | 设置、快捷键和界面语言 |
| `src-tauri/src/` | 原生窗口、通知、系统快捷键与文件同步 |
| `mcp/server.mjs` | 本地 MCP 服务 |

构建工作流会在两个平台运行 JavaScript 测试、真实 stdio MCP 读写测试、快捷指令生成器契约测试和原生库测试；Mac 另外运行 EventKit 内存替身检查，再制作安装包。

## 内置 MCP 的构建与验收

Tauri 的构建/开发前置步骤会执行 `npm run prepare:mcp`：使用 esbuild 将现有服务及依赖合并，下载固定版本的官方 Node 运行时，校验仓库内锁定的 SHA-256，并将程序与许可证放到生成的 `src-tauri/resources/mcp/`。首次构建需要联网；之后可复用经过再次校验的本地缓存。源码、开发依赖与缓存不进入安装包。

- Mac 通用包包含 Apple Silicon 和 Intel 两套运行时；Windows 构建包含对应架构的 `.exe`。
- 发布版仅从安装资源读取路径，不回退系统 Node，不搜索项目目录，不自动配置 Agent 客户端。
- Node 固定版本与哈希在 `scripts/mcp/node-releases.json`，校验依据为 [Node 官方发布校验表](https://nodejs.org/download/release/v22.23.4/SHASUMS256.txt)。升级时须同步版本和每个平台的哈希。
- 许可证保存在 MCP 资源目录的 `THIRD-PARTY-NOTICES.txt` 和各 Node 运行时旁的 `LICENSE`。

```bash
npm run prepare:mcp
npm run test:mcp-bundle
# Mac 通用包准备两套运行时：
npm run prepare:mcp -- --target universal-apple-darwin
```

独立验收会把安装所需文件复制到仓库之外的临时目录，清空子进程 PATH/NODE_PATH，用内置运行时连接六个工具，验证待办与协议读写。数据仅写临时测试目录。关闭时先发送 EOF，必要时仅向所创建的子进程发送 SIGTERM，不升级为强制终止。

GitHub 构建还会检查 Mac `.app` 资源和 Windows 安装器解出的资源，再运行同一套验收；通过后才上传安装包。

需要调试源码 MCP 时，可在配置中将 command 指向本机 Node，args 指向项目 `mcp/server.mjs`，并设置 `FLOAT_TODO_DIR` 为隔离的开发数据目录。这一方式仅用于开发，不写入用户的首次接入说明。
