// Re-evaluate a Mac selection on every tool invocation. A running server can
// outlive both the desktop's first selection and an iCloud outage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { macStorage } from './mac-storage.mjs';

function defaultDirectory(home) {
  if (process.env.TODOBALL_DIR) return process.env.TODOBALL_DIR;
  if (process.platform === 'win32') {
    const cloud = ['iCloudDrive/iCloud~is~workflow~my~workflows', 'iCloudDrive/Shortcuts']
      .map(relative => path.join(home, relative)).find(folder => fs.existsSync(folder));
    if (cloud) return path.join(cloud, 'TodoBall');
  }
  const local = process.platform === 'win32' ? process.env.APPDATA || path.join(home, 'AppData/Roaming')
    : process.env.XDG_DATA_HOME || path.join(home, '.local/share');
  return path.join(local, 'com.threavity.todoball', 'TodoBall');
}

const home = os.homedir();
const standard = process.platform === 'darwin' ? null : {
  directory: defaultDirectory(home), isCloud: false, offline: () => false,
};

export function storage({ readOnly = false } = {}) {
  const source = standard ?? macStorage(home, process.env.TODOBALL_DIR, readOnly);
  const check = () => {
    if (source.offline()) throw new Error('iCloud 暂时不可用。现在只能新增待办，原清单和个人约定请等恢复后再操作。');
  };
  const prepare = () => {
    if (readOnly) throw new Error('Read-only storage');
    check();
    if (!source.isCloud) fs.mkdirSync(source.directory, { recursive: true });
  };
  return { ...source, file: path.join(source.directory, 'todos.json'), check, prepare };
}
