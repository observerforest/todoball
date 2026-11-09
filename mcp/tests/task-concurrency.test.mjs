import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';
import { acquireTaskLock } from '../protocol-lock.mjs';

const legacy = { command: process.execPath, args: [fileURLToPath(new URL('../server.mjs', import.meta.url))] };
const native = process.env.TODOBALL_MCP_BINARY;

/**
 * Start two real writers against isolated files and a shared child-only home.
 * @param {import('node:test').TestContext} t Owning test context.
 * @param {{command: string, args: string[]}} second The second server command.
 * @returns {Promise<object>} Shared paths and initialized MCP clients.
 */
async function fixture(t, second) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'float-task-concurrency-'));
  const home = path.join(root, 'home'); const directory = path.join(root, 'data');
  fs.mkdirSync(home); const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (const server of [legacy, second]) {
    const rpc = createStdioClient(server.command, server.args, {
      env: { ...process.env, HOME: home, USERPROFILE: home, TODOBALL_DIR: directory },
    });
    clients.push(rpc);
    await rpc.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'task-lock-test', version: '1' } });
    rpc.notify('notifications/initialized');
  }
  return { root, home, directory, clients };
}

/**
 * Retry only explicit local lock contention, keeping the same requested mutation.
 * @param {object} client Initialized stdio client.
 * @param {string} label Unique text for an addition in this test.
 * @returns {Promise<void>} Resolves after a successful write, rejects all other errors.
 */
async function add(client, label) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await client.request('tools/call', { name: 'add_todo', arguments: { text: label } });
    if (result.isError !== true) return;
    assert.match(JSON.stringify(result), /data_busy/);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('task lock remained busy after bounded retries');
}

for (const [name, second] of [['legacy + legacy', legacy], ['legacy + native', native && { command: native, args: [] }]]) {
  test(`${name}: task writers share the lock and retain every concurrent addition`, { skip: !second, timeout: 30_000 }, async t => {
    const f = await fixture(t, second);
    const release = acquireTaskLock(path.join(f.home, '.todoball', 'locks', 'tasks'));
    try {
      for (const rpc of f.clients) {
        const result = await rpc.request('tools/call', { name: 'add_todo', arguments: { text: 'must not write' } });
        assert.equal(result.isError, true); assert.match(JSON.stringify(result), /data_busy/);
      }
      assert.equal(fs.existsSync(path.join(f.directory, 'todos.json')), false);
    } finally { release(); }
    await Promise.all(f.clients.map(async (client, writer) => {
      for (let index = 0; index < 12; index++) await add(client, `${writer}:${index}`);
    }));
    const items = JSON.parse(fs.readFileSync(path.join(f.directory, 'todos.json'), 'utf8')).items;
    assert.equal(items.length, 24);
    assert.deepEqual(new Set(items.map(item => item.text)), new Set(Array.from({ length: 24 }, (_, index) => `${Math.floor(index / 12)}:${index % 12}`)));
    assert.equal(fs.existsSync(path.join(f.home, '.todoball', 'locks', 'tasks')), false);
  });
}

test('legacy MCP refuses an undownloaded task file and releases the task lock', async t => {
  const f = await fixture(t, legacy);
  fs.mkdirSync(f.directory); fs.writeFileSync(path.join(f.directory, '.todos.json.icloud'), 'cloud');
  const result = await f.clients[0].request('tools/call', { name: 'add_todo', arguments: { text: 'must not overwrite' } });
  assert.equal(result.isError, true); assert.match(JSON.stringify(result), /task_data_not_ready/);
  assert.equal(fs.existsSync(path.join(f.directory, 'todos.json')), false);
  assert.equal(fs.existsSync(path.join(f.home, '.todoball', 'locks', 'tasks')), false);
});
