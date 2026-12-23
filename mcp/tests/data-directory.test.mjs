import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

const native = process.env.TODOBALL_MCP_BINARY;
const cloudPath = home => process.platform === 'darwin'
  ? path.join(home, 'Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents')
  : path.join(home, 'iCloudDrive/Shortcuts');

for (const implementation of ['javascript', 'native']) {
  for (const cloud of process.platform === 'darwin' || process.platform === 'win32' ? [false, true] : [false]) {
    test(`${implementation}: ${cloud ? 'iCloud' : 'local'} storage uses TodoBall and leaves the old directory untouched`, {
      skip: implementation === 'native' && !native ? 'Set TODOBALL_MCP_BINARY to verify the native resolver' : false,
    }, async t => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-path-contract-'));
      // A Mac without a visible cloud needs a desktop choice before MCP can write.
      if (process.platform === 'darwin' && !cloud) {
        fs.mkdirSync(path.join(home, '.todoball'), { mode: 0o700 });
        fs.writeFileSync(path.join(home, '.todoball/storage-source.json'), '{"version":1,"source":"local"}', { mode: 0o600 });
      }
      const localRoot = process.platform === 'darwin' ? path.join(home, 'Library/Application Support')
        : process.platform === 'win32' ? path.join(home, 'AppData/Roaming') : path.join(home, '.local/share');
      const base = cloud ? cloudPath(home) : localRoot;
      const directory = cloud ? path.join(base, 'TodoBall') : path.join(base, 'com.threavity.todoball/TodoBall');
      const oldDirectory = cloud ? path.join(base, 'FloatTodo') : path.join(base, 'com.floattodo.app/FloatTodo');
      fs.mkdirSync(oldDirectory, { recursive: true });
      const oldData = '{"version":1,"items":[{"id":"old","text":"old namespace","status":"todo"}]}';
      fs.writeFileSync(path.join(oldDirectory, 'todos.json'), oldData);
      const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: localRoot, XDG_DATA_HOME: localRoot };
      delete env.TODOBALL_DIR;
      delete env.FLOAT_TODO_DIR;
      const rpc = createStdioClient(implementation === 'native' ? native : process.execPath,
        implementation === 'native' ? [] : [fileURLToPath(new URL('../server.mjs', import.meta.url))], { env });
      t.after(async () => { await rpc.close(); fs.rmSync(home, { recursive: true, force: true }); });
      const initialized = await rpc.request('initialize', {
        protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'directory-contract-test', version: '1' },
      });
      assert.equal(initialized.serverInfo.name, 'todoball');
      rpc.notify('notifications/initialized');
      const result = await rpc.request('tools/call', { name: 'add_todo', arguments: { text: 'new namespace' } });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      const saved = JSON.parse(fs.readFileSync(path.join(directory, 'todos.json'), 'utf8'));
      assert.deepEqual(saved.items.map(item => item.text), ['new namespace']);
      assert.equal(fs.readFileSync(path.join(oldDirectory, 'todos.json'), 'utf8'), oldData);
      assert.equal(fs.existsSync(path.join(home, '.float-todo')), false);
      assert.equal(fs.existsSync(path.join(home, '.todoball/locks')), true);
    });
  }
}
