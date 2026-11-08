import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runtimeTargets } from './targets.mjs';
import { sha256 } from './runtime.mjs';
import { createStdioClient } from './stdio-client.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--resources')) throw new Error('Usage: smoke.mjs [--resources <mcp-resource-directory>]');
const resources = args[1] ? path.resolve(args[1]) : fileURLToPath(new URL('../../src-tauri/resources/mcp', import.meta.url));
const manifest = JSON.parse(await fs.readFile(path.join(resources, 'manifest.json'), 'utf8'));
const key = runtimeTargets()[0];
const runtime = manifest.runtimes[key];
assert.ok(runtime, `Missing ${key} runtime`);
assert.equal(sha256(await fs.readFile(path.join(resources, runtime.path))), runtime.sha256);
assert.equal(sha256(await fs.readFile(path.join(resources, 'server.mjs'))), manifest.serverSha256);
// The server gets only shipped files in a path with spaces, outside the checkout.
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'Float Todo bundled MCP '));
const executable = path.join(temporary, key.startsWith('win-') ? 'node.exe' : 'node');
const server = path.join(temporary, 'server.mjs');
const data = path.join(temporary, 'Desktop Data');
let client;
try {
  await fs.copyFile(path.join(resources, runtime.path), executable);
  await fs.copyFile(path.join(resources, 'server.mjs'), server);
  if (!key.startsWith('win-')) await fs.chmod(executable, 0o755);
  await fs.mkdir(data);
  client = createStdioClient(executable, [server], {
    cwd: temporary, env: { ...process.env, PATH: '', NODE_PATH: '', NODE_OPTIONS: '', FLOAT_TODO_DIR: data },
  });
  const initialized = await client.request('initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bundled-mcp-smoke', version: '1' },
  });
  assert.equal(initialized.serverInfo.name, 'float-todo');
  client.notify('notifications/initialized');
  const tools = (await client.request('tools/list')).tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['add_todo', 'delete_todo', 'list_todos', 'read_protocol', 'update_todo', 'write_protocol']);
  const call = async (name, arguments_ = {}) => {
    const result = await client.request('tools/call', { name, arguments: arguments_ });
    assert.ok(!result.isError, JSON.stringify(result));
    return result;
  };
  const initial = await call('read_protocol');
  assert.equal(initial.structuredContent.revision, null);
  const listed = await call('list_todos');
  assert.ok(listed.content[0].text.includes(path.join(data, 'todos.json')));
  assert.deepEqual(await fs.readdir(data), []);
  await call('add_todo', { text: 'Bundled runtime acceptance', tag: 'test' });
  let tasks = JSON.parse(await fs.readFile(path.join(data, 'todos.json'), 'utf8'));
  assert.equal(tasks.items.length, 1);
  const id = tasks.items[0].id;
  await call('update_todo', { id, status: 'done' });
  tasks = JSON.parse(await fs.readFile(path.join(data, 'todos.json'), 'utf8'));
  assert.equal(tasks.items[0].status, 'done');
  await call('write_protocol', { personal_notes: 'Temporary acceptance only', expected_revision: null });
  assert.equal((await call('read_protocol')).structuredContent.personal_notes, 'Temporary acceptance only');
  await call('delete_todo', { id });
  tasks = JSON.parse(await fs.readFile(path.join(data, 'todos.json'), 'utf8'));
  assert.equal(tasks.items[0].deleted, true);
  console.log(`Bundled MCP passed: ${key}, six tools, shared data, isolated directory, empty PATH, no source/dependencies.`);
} finally {
  // Keep evidence in place if a child cannot stop; never delete files beneath a live test process.
  if (client) await client.close();
  await fs.rm(temporary, { recursive: true, force: true });
}
