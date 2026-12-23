// Keep in sync with the desktop/native MCP selector in storage_source.rs.
import path from 'node:path';
import { directory, regular, ensure, publish, readLocal, dataless, unavailable, withTaskLock } from './mac-storage-files.mjs';

const choice = () => { throw new Error('请先打开 Mac 上的 TodoBall，选择要用的清单。'); };

function hasTasks(home, dir) {
  return Boolean(directory(home, dir) && (regular(path.join(dir, 'todos.json')) || regular(path.join(dir, '.todos.json.icloud'))));
}

function select(home, cloud, local, readOnly) {
  const state = path.join(home, '.todoball'), marker = path.join(state, 'storage-source.json');
  function remembered() {
    if (!directory(home, state)) return undefined;
    const bytes = readLocal(marker, 1024);
    if (!bytes) return undefined;
    let value;
    // This flat record contains exactly two keys and one string value.
    // JSON.parse alone silently accepts duplicate (even escaped) keys.
    const raw = bytes.toString('utf8');
    const strings = /"(?:[^"\\]|\\.)*"/g;
    if (raw.match(strings)?.length !== 3) unavailable();
    // Mirror the native u8 parser even when JS rounds a decimal to 1.
    if (!/:\s*1\s*[,}]/.test(raw.replace(strings, '""'))) unavailable();
    try { value = JSON.parse(raw); } catch { unavailable(); }
    if (value?.version !== 1 || Object.keys(value).length !== 2) unavailable();
    if (value.source === 'icloud') return cloud;
    if (value.source === 'local') return local;
    unavailable();
  }
  function initial() {
    if (!directory(home, path.dirname(cloud))) choice();
    const localTasks = hasTasks(home, local), cloudTasks = hasTasks(home, cloud);
    if (cloudTasks && localTasks) choice();
    return localTasks ? 'local' : cloudTasks ? 'icloud' : 'new';
  }
  const recorded = remembered();
  if (recorded) return recorded;
  const available = initial();
  if (readOnly) return available === 'new' ? null : available === 'local' ? local : cloud;
  return withTaskLock(home, () => {
    const chosen = remembered();
    if (chosen) return chosen;
    const source = initial();
    if (source === 'new') {
      ensure(home, cloud);
      if (hasTasks(home, cloud)) unavailable();
      publish(home, path.join(cloud, 'todos.json'), Buffer.from('{"version":1,"items":[]}'));
    }
    publish(home, marker, Buffer.from(JSON.stringify({ version: 1, source: source === 'new' ? 'icloud' : source })));
    return source === 'local' ? local : cloud;
  });
}

/**
 * Select the task directory again for each tool call, including after desktop setup.
 * @param {string} home Current user's home.
 * @param {string|undefined} custom An existing explicit configuration takes precedence.
 * @param {boolean} readOnly Skip marker and library initialization when only looking up the directory.
 * @returns {object} Fixed directory for this transaction and a fresh availability check.
 */
export function macStorage(home, custom, readOnly) {
  const cloud = path.join(home, 'Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/TodoBall');
  const local = path.join(home, 'Library/Application Support/com.threavity.todoball/TodoBall');
  const selected = custom || select(home, cloud, local, readOnly);
  const fresh = selected === null;
  const dir = selected ?? cloud;
  const isCloud = path.normalize(dir).replace(/\/$/, '') === cloud;
  const offline = () => {
    if (!isCloud || fresh) return false;
    const root = directory(home, cloud);
    if (!root) return true;
    const file = path.join(cloud, 'todos.json');
    const tasks = regular(file), placeholder = regular(path.join(cloud, '.todos.json.icloud'));
    return !tasks || !!placeholder || dataless([[cloud, root], [file, tasks]]);
  };
  return { directory: isCloud ? cloud : dir, isCloud, fresh, offline };
}
