import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mcpTargets } from './targets.mjs';
import { sha256 } from './hash.mjs';
import { createStdioClient } from './stdio-client.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--resources')) throw new Error('Usage: smoke.mjs [--resources <mcp-resource-directory>]');
const resources = args[1] ? path.resolve(args[1]) : fileURLToPath(new URL('../../src-tauri/resources/mcp', import.meta.url));
const manifest = JSON.parse(await fs.readFile(path.join(resources, 'manifest.json'), 'utf8'));
assert.equal(manifest.formatVersion, 2);
assert.equal(manifest.implementation, 'native');
assert.equal(manifest.nodeVersion, undefined);
async function resourceFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await resourceFiles(path.join(directory, entry.name), relative + '/'));
    else { assert.ok(entry.isFile(), `Unexpected resource type: ${relative}`); files.push(relative); }
  }
  return files;
}
for (const binary of Object.values(manifest.binaries)) {
  assert.ok(!path.isAbsolute(binary.path) && !binary.path.split(/[\\/]/).includes('..'), 'Invalid binary path');
  const bytes = await fs.readFile(path.join(resources, binary.path));
  assert.equal(sha256(bytes), binary.sha256);
  assert.equal(bytes.length, binary.size);
}
const rustLicenses = await fs.readdir(path.join(resources, 'rust-licenses'));
assert.ok(rustLicenses.includes('MIT.txt') && rustLicenses.includes('Apache-2.0.txt'));
assert.ok(rustLicenses.every(name => name.endsWith('.txt')));
assert.deepEqual((await resourceFiles(resources)).sort(), [
  'manifest.json', 'THIRD-PARTY-NOTICES.txt', 'RUST-THIRD-PARTY-NOTICES.html',
  ...rustLicenses.map(name => `rust-licenses/${name}`), ...Object.values(manifest.binaries).map(binary => binary.path),
].sort(), 'Only native executables, manifest and licenses may ship; no leftover Node runtime');
const target = mcpTargets()[0];
const key = target.key;
const binary = manifest.binaries[key];
assert.ok(binary, `Missing ${key} native executable`);
// Ship only the native executable, without Node, source files or project dependencies.
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'TodoBall native MCP '));
const executable = path.join(temporary, target.executable);
const fixtureHome = path.join(temporary, 'Smoke Account MCP 418');
const data = path.join(fixtureHome, 'Desktop Data');
let client;
try {
  await fs.copyFile(path.join(resources, binary.path), executable);
  if (!key.startsWith('win-')) await fs.chmod(executable, 0o755);
  await fs.mkdir(data, { recursive: true });
  const isolatedEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !['PATH', 'NODE_PATH', 'NODE_OPTIONS', 'HOME', 'USERPROFILE'].includes(name.toUpperCase())));
  client = createStdioClient(executable, [], {
    cwd: temporary, env: { ...isolatedEnv, PATH: '', NODE_PATH: '', NODE_OPTIONS: '',
      HOME: fixtureHome, USERPROFILE: fixtureHome, TODOBALL_DIR: data },
  });
  const initialized = await client.request('initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bundled-mcp-smoke', version: '1' },
  });
  assert.equal(initialized.serverInfo.name, 'todoball');
  client.notify('notifications/initialized');
  const tools = (await client.request('tools/list')).tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['add_todo', 'delete_todo', 'list_todos', 'read_protocol', 'update_todo', 'write_protocol']);
  const call = async (name, arguments_ = {}) => {
    const result = await client.request('tools/call', { name, arguments: arguments_ });
    assert.ok(!JSON.stringify(result).includes(path.basename(fixtureHome)), name + ' exposed the account');
    assert.ok(!result.isError, JSON.stringify(result));
    return result;
  };
  const initial = await call('read_protocol');
  assert.equal(initial.structuredContent.revision, null);
  const listed = await call('list_todos');
  assert.ok(listed.content[0].text.split('\n').includes('数据文件：' + path.join('~', 'Desktop Data', 'todos.json')));
  assert.deepEqual(await fs.readdir(data), []);
  await call('add_todo', { text: 'Native MCP acceptance', tag: 'test' });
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
  console.log(`Native MCP passed: ${key}, six tools, shared data, isolated directory, empty PATH, no Node, source or dependencies.`);
} finally {
  // Keep evidence in place if a child cannot stop; never delete files beneath a live test process.
  if (client) await client.close();
  await fs.rm(temporary, { recursive: true, force: true });
}
