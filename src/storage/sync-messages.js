export const syncMessages = {
  zh: {
    dataSync: '同步待办', dataSyncBusy: '正在同步…', dataSyncDone: '已读取可用的最新数据，点击可再次同步',
    dataSyncPartial: '已导入 {count} 条；部分手机文件仍待处理，原文件已保留。',
    dataSyncError: '已刷新数据；部分手机文件仍待处理，原文件已保留，请稍后再同步。',
    dataSyncReadError: '暂时无法读取数据文件，请稍后再点同步。',
    dataSyncCloud: '读取 iCloud 文件夹；手机上的新记录需先由 iCloud 传到这台电脑。',
    dataSyncLocal: '当前仅本机：可刷新本机数据，尚未连接 iCloud 文件夹。',
    dataSyncPreview: '仅刷新此浏览器的数据，不连接 iCloud。',
  },
  en: {
    dataSync: 'Sync tasks', dataSyncBusy: 'Syncing…', dataSyncDone: 'Latest available data loaded. Click to sync again.',
    dataSyncPartial: 'Imported {count}. Some phone files still need processing and were kept.',
    dataSyncError: 'Data refreshed. Some phone files still need processing and were kept; try syncing again later.',
    dataSyncReadError: 'Data files could not be read. Try syncing again later.',
    dataSyncCloud: 'Reads the iCloud folder. New phone captures must reach this computer through iCloud first.',
    dataSyncLocal: 'Local only: refreshes data on this computer. No iCloud folder is connected.',
    dataSyncPreview: 'Refreshes this browser’s data only; does not connect to iCloud.',
  },
};
