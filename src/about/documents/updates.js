export const updates = {
  id: 'updates',
  zh: {
    title: '版本与更新',
    summary: '当前采用手动下载安装；没有后台检查、下载或自动安装更新。',
    sections: [
      { title: '待发布', items: ['日程与全部事项的新导航、可拖拽的日程安排和独立双计时。', '设置及协议页面调整、悬浮输入、紧凑状态选择器。', '新增最小化到系统托盘，隐藏窗口与圆球后保留计时。', '新增离线可读的隐私、数据管理、第三方服务和开源说明，以及反馈联系入口。'], paragraphs: ['这些是当前开发版本的变化，不代表已有对应版本的公开安装包。'] },
      { title: '如何更新', paragraphs: ['通过设置里的官网入口查看实际发布的版本与安装说明。现在没有后台更新检查；本页也不会联网判断有没有新版本。', '安装前先退出旧应用，备份数据，并查看该版本的数据兼容说明。新版本是否需要更改 MCP 配置或重新授权，以那次发布说明为准。不要同时运行旧版和新版写入同一个数据目录。'] },
      { title: '应用版本与政策日期', paragraphs: ['应用版本标识安装的软件；隐私说明的日期标识说明内容。两者分别维护。正式版本发布时记录版本号、日期、修复和已知问题；政策发生变化时另行记录生效日期与变化内容。'] },
    ],
  },
  en: {
    title: 'Version and updates',
    summary: 'Updates are downloaded and installed manually. There is no background update check, download or automatic installation.',
    sections: [
      { title: 'Unreleased', items: ['New Schedule and All navigation, draggable scheduling and independent dual timers.', 'Updated Settings and Protocol pages, floating input and compact status selector.', 'Minimize to the system tray while hiding both the window and bubble and keeping timers running.', 'Offline privacy, data management, service and open-source notices, plus a feedback contact.'], paragraphs: ['These describe the current development version, not an already available public installer.'] },
      { title: 'How to update', paragraphs: ['Use the Website entry in Settings to view actual releases and installation instructions. There is no background update check, and this page does not contact a server to check for newer versions.', 'Quit the old app, back up data and read that release’s compatibility notes before installing. Any need to change MCP configuration or grant permissions again will be described in the release notes. Do not run old and new copies writing to the same data directory simultaneously.'] },
      { title: 'Application version and policy date', paragraphs: ['The application version identifies the software. A privacy notice date identifies its content. They are maintained separately. Published releases should record version, date, fixes and known issues; policy changes have their own effective date and change description.'] },
    ],
  },
};
