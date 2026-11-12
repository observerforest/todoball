import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

const servers = [
  ['JavaScript', process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))]],
  ['native', process.env.TODOBALL_MCP_BINARY, []],
];
for (const [name, command, args] of servers) {
  test(`${name}: untagged output is Ideas while stored tags remain compatible`, { skip: !command }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-untagged-'));
    const home = path.join(root, 'home'); const directory = path.join(root, 'data');
    fs.mkdirSync(home);
    const rpc = createStdioClient(command, args, { env: { ...process.env, HOME: home, USERPROFILE: home, TODOBALL_DIR: directory } });
    t.after(async () => { await rpc.close(); fs.rmSync(root, { recursive: true, force: true }); });
    await rpc.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'tag-test', version: '1' } });
    rpc.notify('notifications/initialized');
    const call = async (name, arguments_ = {}) => {
      const response = await rpc.request('tools/call', { name, arguments: arguments_ });
      assert.notEqual(response.isError, true);
      return response.content[0].text;
    };
    assert.match(await call('add_todo', { text: 'An idea' }), /#想法 An idea/);
    await call('add_todo', { text: 'Custom', tag: '其他项目' });
    const file = path.join(directory, 'todos.json');
    const original = fs.readFileSync(file, 'utf8');
    const items = JSON.parse(original).items;
    assert.equal(items[0].tag, '其他');
    const listed = await call('list_todos');
    assert.match(listed, /#想法 An idea/);
    assert.match(listed, /#其他项目 Custom/);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    assert.match(await call('update_todo', { id: items[1].id, tag: '' }), /#想法 Custom/);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).items[1].tag, '其他');
  });
}
