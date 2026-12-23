import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';
import { protocolContentVersion } from '../protocol-version.mjs';

const servers = [
  ['Node', process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))]],
  ['native', process.env.TODOBALL_MCP_BINARY, []],
];
const account = 'Test Account MCP 4817';
const appData = path.join('com.threavity.todoball', 'TodoBall');
const macCloud = path.join('Library', 'Mobile Documents', 'iCloud~is~workflow~my~workflows', 'Documents');

async function fixture(t, command, args, layout = 'local') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-display-'));
  const windowsLayout = layout === 'windows';
  const home = windowsLayout ? path.win32.join('C:\\Users', account) : path.join(root, 'Users', account);
  if (!windowsLayout) fs.mkdirSync(home, { recursive: true });
  if (layout === 'local' && process.platform === 'darwin') {
    fs.mkdirSync(path.join(home, '.todoball'), { mode: 0o700 });
    fs.writeFileSync(path.join(home, '.todoball/storage-source.json'), '{"version":1,"source":"local"}', { mode: 0o600 });
  }
  const roaming = path.join(home, 'AppData', 'Roaming');
  const xdg = path.join(home, '.local', 'share');
  const local = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? roaming : xdg;
  let directory = path.join(local, appData);
  if (layout === 'cloud') {
    directory = path.join(home, macCloud, 'TodoBall');
    fs.mkdirSync(path.dirname(directory), { recursive: true });
  }
  if (windowsLayout) directory = path.win32.join(home, 'AppData', 'Roaming', 'com.threavity.todoball', 'TodoBall');
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: roaming, XDG_DATA_HOME: xdg };
  delete env.TODOBALL_DIR; // The host's default directory selection is tested without an override.
  if (windowsLayout) env.TODOBALL_DIR = directory; // Foreign path spelling; the call only reads an empty list.
  const rpc = createStdioClient(command, args, { cwd: root, env });
  t.after(async () => {
    try { await rpc.close(); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  await rpc.request('initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'display-test', version: '1' },
  });
  rpc.notify('notifications/initialized');
  async function call(name, args = {}, expectError = false) {
    let result;
    try { result = await rpc.request('tools/call', { name, arguments: args }); }
    catch (error) {
      if (!expectError) throw error;
      // The SDK can reject an invalid call at JSON-RPC level before its tool handler runs.
      const rejection = JSON.parse(error.message);
      assert.equal(typeof rejection.code, 'number');
      result = { isError: true, error: rejection };
    }
    assert.equal(JSON.stringify(result).includes(account), false, name + ' exposed the home directory');
    assert.equal(result.isError === true, expectError, name);
    return result;
  }
  return { call, home, directory, display: path.join('~', path.relative(home, directory), 'todos.json') };
}

for (const [label, command, args] of servers) {
  const skip = !command && 'Set TODOBALL_MCP_BINARY to run the native server';
  test(label + ' MCP abbreviates the home in all six tools and their errors', { skip }, async t => {
    const { call, home, directory, display } = await fixture(t, command, args);
    const empty = await call('list_todos');
    const fileLine = empty.content[0].text.split('\n').find(line => line.startsWith('数据文件：'));
    // Win32 accepts both separators, including within the same path.
    assert.equal(process.platform === 'win32' ? fileLine?.replaceAll('/', '\\') : fileLine, '数据文件：' + display);
    assert.equal(fs.existsSync(directory), false);
    const context = path.join(home, 'Documents', 'fixture.txt');
    const shown = path.join('~', 'Documents', 'fixture.txt');
    assert.ok((await call('add_todo', { text: context })).content[0].text.includes(shown));
    const tasks = path.join(directory, 'todos.json');
    const [item] = JSON.parse(fs.readFileSync(tasks, 'utf8')).items;
    assert.equal(item.text, context);
    for (const reply of [await call('list_todos'), await call('update_todo', { id: item.id, status: 'done' }),
      await call('delete_todo', { id: item.id })]) {
      assert.ok(reply.content[0].text.includes(shown));
    }
    assert.equal(JSON.parse(fs.readFileSync(tasks, 'utf8')).items[0].text, context);

    const written = await call('write_protocol', { personal_notes: context, expected_revision: null });
    assert.equal(written.structuredContent.personal_notes, shown);
    const protocol = path.join(directory, 'protocol.json');
    assert.ok(fs.readFileSync(protocol, 'utf8').includes(account));
    const { structuredContent: body } = await call('read_protocol');
    assert.equal(body.revision, written.structuredContent.revision);
    assert.equal(body.personal_notes, shown);
    assert.equal(body.content_version, protocolContentVersion('zh', body.full_protocol, shown, body.auto_collect));
    const previousVersion = protocolContentVersion('zh', body.full_protocol.replace(shown, context), context, body.auto_collect);
    const refreshed = (await call('read_protocol', { known_content_version: previousVersion })).structuredContent;
    assert.equal(refreshed.unchanged, false);
    assert.equal(refreshed.personal_notes, shown);
    assert.equal((await call('read_protocol', { known_content_version: body.content_version })).structuredContent.unchanged, true);

    await call('update_todo', { id: context, status: 'done' }, true);
    await call('delete_todo', { id: context }, true);
    await call('add_todo', { text: 42, [context]: 1 }, true);
    await call(context, {}, true);
    fs.unlinkSync(tasks);
    fs.mkdirSync(tasks);
    await call('list_todos', {}, true);
    await call('add_todo', { text: 'unwritable' }, true);
    fs.unlinkSync(protocol);
    fs.mkdirSync(protocol);
    await call('read_protocol', {}, true);
    await call('write_protocol', { personal_notes: context, expected_revision: null }, true);
  });

  test(label + ' MCP labels an empty Mac iCloud list using its home-relative filename', {
    skip: skip || process.platform !== 'darwin',
  }, async t => {
    const { call, display } = await fixture(t, command, args, 'cloud');
    assert.ok((await call('list_todos')).content[0].text.includes('数据文件：' + display));
  });

  // On Windows the all-tools test above exercises real APPDATA selection in a temporary profile.
  test(label + ' MCP displays a Windows profile path over stdio on other hosts', {
    skip: skip || process.platform === 'win32',
  }, async t => {
    const { call } = await fixture(t, command, args, 'windows');
    const listed = (await call('list_todos')).content[0].text.replaceAll('\\', '/');
    assert.ok(listed.split('\n').includes('数据文件：~/AppData/Roaming/com.threavity.todoball/TodoBall/todos.json'));
  });
}
