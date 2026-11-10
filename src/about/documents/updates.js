export const updates = {
  id: 'updates',
  zh: {
    title: '版本与更新',
    summary: '启动后可自动检查新版本，下载和安装由你确认。',
    sections: [
      { title: '待发布', items: ['日程与全部事项的新导航、可拖拽的日程安排和独立双计时。', '设置及协议页面调整、悬浮输入、紧凑状态选择器。', '新增最小化到系统托盘，隐藏窗口与圆球后保留计时。', '新增离线可读的隐私、数据管理、第三方服务和开源说明，以及反馈联系入口。'], paragraphs: ['这些是当前开发版本的变化，不代表已有对应版本的公开安装包。'] },
      { title: '如何更新', paragraphs: ["桌面版的“自动检查更新”默认开启，每次启动约 30 秒后向 GitHub 检查一次；可在“设置 → 关于”关闭，也可以手动检查。GitHub 会收到 IP 地址、应用版本及常规请求信息，不会收到事项、个人约定或本地数据路径。发现新版本只显示标记；只有你点击确认后才下载和安装，并在安装前验证签名。", '安装前先保存内容、备份数据，并查看该版本的数据兼容说明；应用内安装完成后会重启。手动替换安装包时请先退出旧应用。新版本是否需要更改 MCP 配置或重新授权，以那次发布说明为准。不要同时运行旧版和新版写入同一个数据目录。'] },
      { title: '应用版本与政策日期', paragraphs: ['应用版本标识安装的软件；隐私说明的日期标识说明内容。两者分别维护。正式版本发布时记录版本号、日期、修复和已知问题；政策发生变化时另行记录生效日期与变化内容。'] },
    ],
  },
  en: {
    title: 'Version and updates',
    summary: 'The app can check for new versions after launch. You choose when to download and install.',
    sections: [
      { title: 'Unreleased', items: ['New Schedule and All navigation, draggable scheduling and independent dual timers.', 'Updated Settings and Protocol pages, floating input and compact status selector.', 'Minimize to the system tray while hiding both the window and bubble and keeping timers running.', 'Offline privacy, data management, service and open-source notices, plus a feedback contact.'], paragraphs: ['These describe the current development version, not an already available public installer.'] },
      { title: 'How to update', paragraphs: ["Automatic update checks are enabled by default in the desktop app. About 30 seconds after each launch, the app checks GitHub once. You can turn this off in Settings → About or check manually. GitHub receives your IP address, app version and ordinary request information, but no tasks, personal conventions or local data paths. A new version only adds an indicator; you choose when to download and install, and the signature is verified before installation.", 'Save your work, back up data and read the release’s compatibility notes before installing. In-app installation restarts TodoBall; quit the old app before manually replacing it. Any need to change MCP configuration or grant permissions again will be described in the release notes. Do not run old and new copies writing to the same data directory simultaneously.'] },
      { title: 'Application version and policy date', paragraphs: ['The application version identifies the software. A privacy notice date identifies its content. They are maintained separately. Published releases should record version, date, fixes and known issues; policy changes have their own effective date and change description.'] },
    ],
  },
};
