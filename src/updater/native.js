/** @param {Function} invoke Tauri command bridge. @returns {object} Fixed native update operations; preview callers must disable them. */
export function nativeUpdater(invoke) {
  return {
    check: () => invoke('updater_check'),
    download: () => invoke('updater_download'),
    install: () => invoke('updater_install'),
    restart: () => invoke('plugin:process|restart'),
  };
}
