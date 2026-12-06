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
TODOBALL_DIR="$PWD/.dev-data" npm run dev
```

该变量隔离数据文件；苹果提醒事项联动配置按真实数据目录分别保存，测试目录需要单独选择清单并启用，不会继承正式数据目录的同步授权配置。窗口位置、语言和固定等偏好仍使用 App 的本机配置。不要在测试目录授权同步到个人真实提醒清单。

## 检查

```bash
npm test
npm ci --prefix mcp --ignore-scripts
npm test --prefix mcp
npm run prepare:mcp
npm run test:mcp-native
cargo test --locked --manifest-path mcp/native/Cargo.toml
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
python3 -m unittest discover -s scripts/shortcuts -p 'test_*.py'
```

JavaScript 测试覆盖协议读写、版本冲突与草稿保留、日程布局与数据、提醒默认时间、计时状态、悬浮球、语言、快捷键以及窗口生命周期。项目目前没有单独的 TypeScript 类型检查命令。自动测试不能替代原生通知、系统权限和跨设备同步验收。

手机导入测试覆盖稳定编号去重、保存失败不确认、迟到和损坏记录、暂停时的提醒归属、原生接口异常。Rust 库测试使用临时目录验证独立捕获文件与确认恢复；Mac 的 `bash scripts/test-apple-reminders.sh` 用内存替身执行真实协调逻辑，不访问个人提醒事项。手机提醒实际验收见 [iPhone 记录与提醒](iphone.md)。

Mac 的 `bash scripts/test-desktop-notifications.sh` 用模拟通知中心验证前台展示策略、授权检查、系统接收结果和超时回调，不申请权限、不发送真实通知。实际横幅需要安装版分别在卡片前台、失去焦点和收起时验收；专注模式和系统通知设置仍决定最终展示。

提醒队列测试覆盖明确失败的有限重试、结果未知时不重发、取消和改时后的迟到回执、重复页面同步及接收回执丢失。Mac 回执代表系统接受请求；其他平台沿用插件，回执只代表插件接受发送任务，两者都不等于用户看到了横幅。

快捷指令源定义、生成和签名校验说明见 [mobile/shortcuts](../mobile/shortcuts/README.md)。重新签名会把通用工作流定义上传给 Apple 校验，不能加入账户、联系人、个人事项或书签；不应在普通测试中自动重新签名。

## 打包

```bash
npm ci --prefix mcp --ignore-scripts
npm run build -- --config scripts/release/unsigned.json
```

构建产物位于 `src-tauri/target/release/bundle/`；指定目标架构时，位于 `src-tauri/target/<target>/release/bundle/`。

仓库的 [build 工作流](../.github/workflows/build.yml) 只通过手动触发或正式发布流程调用；推送代码不会自动构建。手动触发时可选 `platforms: both`（默认）、`windows` 或 `macos`，未选择的平台不会启动构建机器。需要两个测试包时选 `both`。正式发布的平台由版本标签指定。完成后从该次运行的 Artifacts 下载。普通构建和上面的本地命令会显式关闭更新制品，不需要更新签名私钥；正式发布才生成签名更新包。更新签名用于验证应用更新，不等同于 Apple Developer 签名、公证或 Windows Authenticode 签名。

## 发布正式版本

1. 同时更新 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 的应用版本；同步相应锁文件中的版本并完成检查，提交版本变更。
2. 建立 `vX.Y.Z` 格式的 **annotated tag**，把面向用户的版本说明写进 tag 注释。单平台发布时在末尾单独写一行 `Platforms: macos` 或 `Platforms: windows`。省略该行或写 `Platforms: both` 都会发布双平台。随后推送该 tag。轻量 tag、预发布格式或版本不一致会在构建前失败。示例：`git tag -a v0.6.0`（在编辑器中写说明），再执行 `git push origin v0.6.0`。
3. 等待 [release 工作流](../.github/workflows/release.yml)。它对选中的平台运行完整的构建和验收。选中的平台全部成功后才创建 **draft GitHub Release**，发布说明取自标签正文，平台字段会被剥离。
4. 从 draft 下载本次所选平台的安装包，逐平台完成真实设备验收。自动检查不会替代系统授权、通知、焦点、安装与升级体验验收。
5. 验收通过后，维护者手动将 draft 发布为最新正式版，再从旧版验证所选平台的更新路径。首次启用更新的旧版本需要手动安装一次；已有更新功能的版本才能检查、下载并验证后续更新。

发布需要 GitHub Actions secrets `TAURI_SIGNING_PRIVATE_KEY` 与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（无密码时可为空）。密钥只提供给正式打包步骤；不应打印、下载或放入 Git。应用内仅保存公钥。更换更新密钥会影响已有客户端的验证，不能直接替换后继续沿用旧更新链路。

单 Mac 草稿有四份附件：`TodoBall-mac.dmg`、通用 `.app.tar.gz`、对应的 `.sig` 和 `latest.json`。单 Windows 草稿包含 `TodoBall-windows.exe`、原名 NSIS 安装包、对应的 `.sig` 和 `latest.json`。双平台草稿沿用两份原名安装包和两份固定下载名。更新清单只列本次发布的平台，Mac 的 Apple 芯片与 Intel 入口指向同一份通用更新包，Windows 入口指向原名 NSIS 包。

工作流用同一 tag 的并发锁避免重叠发布，校验 tag 对象、提交、版本、构建轮次和文件哈希。每轮 CI 制品名称都带运行轮次，不覆盖上一轮产物；重跑应选择全部 jobs（制品必须来自同一轮次），可以补齐内容一致的未完成 draft；遇到已经发布的版本、移动过的 tag、指向其他提交的 draft 或内容不同的同名附件会停止，不覆盖、不自动删除。若打包重跑产生不同的二进制，请先人工检查并清理未发布的 draft，或者使用新的版本号；不要移动已发布 tag。发布过程中不要手动发布 draft，待工作流完成后再操作。

更新检查固定读取 `https://github.com/observerforest/todoball/releases/latest/download/latest.json`。**仓库目前为私有，draft 也不能匿名下载，因此匿名下载与应用自动更新尚不具备公开可用条件。** 正式开放前，需单独确认仓库/发布资源的公开策略并验证匿名访问；本流程不会改变仓库可见性，也不会把 GitHub token 放进客户端。未有正式发布时，找不到更新清单不代表应用已是最新版。

发布脚本的隔离测试可单独运行 `node --test tests/release*.test.js`，使用临时 Git 仓库、假安装包与模拟 GitHub API，不执行安装器、不访问真实数据、不创建 Release。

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
| `mcp/native/` | 随应用分发的独立 Rust MCP 服务 |
| `mcp/server.mjs` | 旧 JavaScript 实现，保留为兼容性参照，不进入安装包 |

构建工作流会在两个平台运行 JavaScript 测试、真实 stdio MCP 读写测试、快捷指令生成器契约测试和原生库测试；Mac 另外运行 EventKit 内存替身检查，再制作安装包。

## 原生 MCP 的构建与验收

Tauri 的构建/开发前置步骤会执行 `npm run prepare:mcp`：从桌面协议源文案生成编译输入，使用 Cargo 按锁定依赖构建 `mcp/native/`，将独立程序、SHA-256 清单和第三方许可证放到生成的 `src-tauri/resources/mcp/`。不下载或分发 Node；Node 仅用于开发、生成文案和驱动测试。

- Mac 通用包含 Apple 芯片和 Intel 两个原生 MCP 程序；Windows 包含对应架构的 `.exe`。
- Windows 原生 MCP 构建启用静态 C 运行库链接，安装包验收会检查实际 `.exe` 的 DLL 导入表，避免额外要求用户安装 VC++ 运行库。
- 原生 MCP 默认通过 stdio 通信，无启动参数，不监听网络端口，不注册后台服务；客户端连接时启动，断开后退出。
- 发布版只从安装资源读取 `executablePath`，不搜索系统 Node 或源码目录，不自动修改 Agent 客户端。
- Rust 依赖锁定在 `mcp/native/Cargo.lock`；构建时按实际解析的依赖收集许可证到 `THIRD-PARTY-NOTICES.txt`。
- `mcp/native/generated/protocol-content.json` 从 `src/protocol/content.js` 和对应语言文案生成，不含个人约定。它是被忽略的编译输入，随协议文字更新重新生成并编译，避免两种实现的内置说明漂移。

```bash
npm run prepare:mcp
npm run test:mcp-bundle
npm run test:mcp-native
# Mac 通用包：需已准备两个 Rust target
npm run prepare:mcp -- --target universal-apple-darwin
# 仅生成协议文案，再运行原生单元测试
npm run generate:mcp-protocol
cargo test --locked --manifest-path mcp/native/Cargo.toml
```

独立验收把原生程序复制到仓库外带空格的临时目录，清空子进程 PATH，用六个工具验证待办与协议读写，不提供 Node、源码或项目依赖。数据只写临时测试目录；关闭时先发送 EOF，必要时仅向所创建的子进程发送 SIGTERM，不升级为强制终止。

`npm run test:mcp-native` 必须找到生成的原生程序，否则失败。测试覆盖工具参数、提醒和状态修改、日程与手机关联字段保留、合并和删除标记、协议限长、版本冲突、共享锁及损坏/未下载文件保护。直接运行测试文件时，需显式设置 `TODOBALL_MCP_BINARY`；未设置会跳过，不能视为原生验收通过。

GitHub 在两个平台运行这些检查，另外检查 Mac `.app` 和 Windows 安装器解出的资源，再运行独立验收，通过后才上传安装包。

Mac 打包后还会执行 `python3 scripts/check-macos-bundle.py <TodoBall.app路径>`，核对最终 `CFBundleIdentifier` 与 `com.threavity.todoball` 一致，并确认新旧 macOS 所需的两项提醒事项用途说明均已打入包。MCP 数据目录测试通过真实 stdio 读写验证本机与 iCloud 路径。系统授权弹窗仍需在 Mac 上实际确认；这些自动检查不会申请权限，也不会访问个人提醒清单。

旧 `mcp/server.mjs` 与 Node.js 只用于兼容性参照或开发调试，不作为用户的安装方式。测试旧服务时同样使用隔离的 `TODOBALL_DIR`，不要操作个人生产数据。
