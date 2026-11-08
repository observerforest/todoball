# 本地预览与开发

[返回首页](../README.md)

## 浏览器预览：无需反复安装

需要 Node.js。在仓库根目录运行：

```bash
npm run preview
```

打开 <http://127.0.0.1:4387/>。修改源码后刷新即可检查清单、日程、计时、协议、设置和球与卡片的交互。

预览只使用当前浏览器的本地存储，不读写桌面或 iCloud 数据。系统通知、全局快捷键、真实鼠标穿透与原生窗口行为需要在桌面版验证；浏览器内的快捷键只对当前页面生效。

## 桌面开发模式

准备 Node.js、Rust 和当前平台的开发工具，参阅 [Tauri 环境准备](https://v2.tauri.app/start/prerequisites/)。在仓库根目录运行：

```bash
npm ci
npm run dev
```

开发模式会直接编译并启动 App，无需制作安装包。验证系统通知时仍需使用正式打包的应用，开发环境、系统权限与通知设置可能影响结果。

测试时可以隔离待办文件：

```bash
FLOAT_TODO_DIR="$PWD/.dev-data" npm run dev
```

该变量仅隔离数据文件，窗口位置、语言和固定等偏好仍使用 App 的本机配置。

## 检查

```bash
npm test
npm ci --prefix mcp --ignore-scripts
npm test --prefix mcp
cargo check --locked --manifest-path src-tauri/Cargo.toml
```

JavaScript 测试覆盖协议读写、版本冲突与草稿保留、日程布局与数据、提醒默认时间、计时状态、悬浮球、语言、快捷键以及窗口生命周期。项目目前没有单独的 TypeScript 类型检查命令。自动测试不能替代原生通知、系统权限和跨设备同步验收。

## 打包

```bash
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
| `src/timer/` | 正计时、倒计时和事项关联 |
| `src/shell/` | 悬浮球、展开收起、拖动、穿透自适应与预览 |
| `src/settings/`、`src/shortcut/`、`src/i18n/` | 设置、快捷键和界面语言 |
| `src-tauri/src/` | 原生窗口、通知、系统快捷键与文件同步 |
| `mcp/server.mjs` | 本地 MCP 服务 |

构建工作流会在两个平台运行 JavaScript 测试、真实 stdio MCP 读写测试，并通过 `rustc --test` 单独验证原生协议锁的存活／退出进程判断与恢复行为，再制作安装包。
