// Keep the storage choice and account boundary consistent across the bilingual notices.
export const listLocation = {
  zh: 'Mac 会记住你使用的是本机清单还是 iCloud 清单。Windows 会优先使用可用的 iCloud“快捷指令”目录，否则使用本机应用数据目录。手动指定的目录在两个平台上都优先。',
  en: 'On a Mac, TodoBall remembers whether you use a local list or an iCloud list. On Windows it uses a supported iCloud Shortcuts folder when available and local app storage otherwise. A manually specified folder takes priority on either platform.',
};

export const accountChange = {
  zh: 'Mac 按路径查找清单，不区分 iCloud 账号。如果换账号后同一路径下有另一份清单，待同步的待办可能会加入新账号的清单。',
  en: 'The Mac app follows the list path without checking the iCloud account. If you switch accounts and another list is available at the same path, pending tasks may go into the new account’s list.',
};
