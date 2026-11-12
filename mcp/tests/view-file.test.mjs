import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

/**
 * Start an MCP writer against disposable task files and a child-only test home.
 * @param {import('node:test').TestContext} t Test owning the subprocess and files.
 * @param {string|null} native Native executable, or null for the JavaScript server.
 * @returns {Promise<object>} Isolated file helpers and task mutation tool.
 */
async function fixture(t, native) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-view-migration-'));
  const home = path.join(root, 'home'), directory = path.join(root, 'data');
  fs.mkdirSync(home);
  const rpc = createStdioClient(native || process.execPath,
    native ? [] : [fileURLToPath(new URL('../server.mjs', import.meta.url))],
    { env: { ...process.env, HOME: home, USERPROFILE: home, TODOBALL_DIR: directory } });
  t.after(async () => { await rpc.close(); fs.rmSync(root, { recursive: true, force: true }); });
  await rpc.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'view-migration-test', version: '1' } });
  rpc.notify('notifications/initialized');
  return { directory, file: name => path.join(directory, name),
    add: text => rpc.request('tools/call', { name: 'add_todo', arguments: { text } }),
  };
}

for (const [implementation, native] of [['javascript', null], ['native', process.env.TODOBALL_MCP_BINARY]]) {
  const options = { skip: implementation === 'native' && !native ? 'Set TODOBALL_MCP_BINARY to verify native writes' : false };
  test(`${implementation}: new task folder uses only TodoBall.txt for its generated view`, options, async t => {
    const f = await fixture(t, native);
    const result = await f.add('one idea');
    assert.notEqual(result.isError, true, JSON.stringify(result));
    assert.deepEqual(fs.readdirSync(f.directory).sort(), ['TodoBall.txt', 'todos.json']);
    assert.match(fs.readFileSync(f.file('TodoBall.txt'), 'utf8'), /one idea/);
  });

  test(`${implementation}: each successful view write removes only the exact legacy file`, options, async t => {
    const f = await fixture(t, native);
    await f.add('original idea');
    const original = JSON.parse(fs.readFileSync(f.file('todos.json'), 'utf8')).items[0];
    fs.writeFileSync(f.file('待办.txt.backup'), 'keep backup');
    fs.writeFileSync(f.file('protocol.json'), '{"notes":"keep conventions"}');
    for (const name of ['second idea', 'third idea']) {
      fs.writeFileSync(f.file('待办.txt'), 'obsolete text recreated by an old app');
      const result = await f.add(name);
      assert.notEqual(result.isError, true, JSON.stringify(result));
      const view = fs.readFileSync(f.file('TodoBall.txt'), 'utf8');
      assert.match(view, /original idea/); assert.ok(view.includes(name));
      assert.equal(fs.existsSync(f.file('待办.txt')), false);
      const items = JSON.parse(fs.readFileSync(f.file('todos.json'), 'utf8')).items;
      assert.deepEqual(items.find(item => item.id === original.id), original);
      assert.equal(fs.readFileSync(f.file('待办.txt.backup'), 'utf8'), 'keep backup');
      assert.equal(fs.readFileSync(f.file('protocol.json'), 'utf8'), '{"notes":"keep conventions"}');
    }
  });

  test(`${implementation}: failed new-view write retains the legacy view`, options, async t => {
    const f = await fixture(t, native);
    fs.mkdirSync(f.file('TodoBall.txt'), { recursive: true });
    fs.writeFileSync(f.file('待办.txt'), 'keep legacy view');
    const result = await f.add('saved task');
    assert.equal(result.isError, true, JSON.stringify(result));
    assert.equal(fs.readFileSync(f.file('待办.txt'), 'utf8'), 'keep legacy view');
    assert.equal(JSON.parse(fs.readFileSync(f.file('todos.json'), 'utf8')).items[0].text, 'saved task');
    assert.deepEqual(fs.readdirSync(f.directory).sort(), ['TodoBall.txt', 'todos.json', '待办.txt']);
  });
}
