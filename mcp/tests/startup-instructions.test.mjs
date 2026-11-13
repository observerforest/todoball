import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

const targets = [
  { name: 'JavaScript', command: process.execPath, args: [fileURLToPath(new URL('../server.mjs', import.meta.url))] },
  { name: 'native', command: process.env.TODOBALL_MCP_BINARY, args: [] },
];
const stored = autoCollect => ({ version: 1, notes: 'Fixture conventions', autoCollect, revision: 'fixture-r1', updatedAt: 1000 });

/**
 * Initialize a real MCP process using only seeded temporary files and an isolated child home.
 * @param {import('node:test').TestContext} t Test responsible for cleanup.
 * @param {{command: string, args: string[]}} target Node or native transport.
 * @param {Record<string, string|object>} files Optional fake protocol files, written before initialization.
 * @returns {Promise<object>} Initialization snapshot, bounded calls and fixture file helpers.
 */
async function fixture(t, target, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-startup-instructions-'));
  const home = path.join(root, 'home'), directory = path.join(root, 'data');
  fs.mkdirSync(home);
  const write = (name, value) => {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  Object.entries(files).forEach(([name, value]) => write(name, value));
  const rpc = createStdioClient(target.command, target.args, {
    cwd: root, env: { ...process.env, HOME: home, USERPROFILE: home, TODOBALL_DIR: directory },
  });
  t.after(async () => { await rpc.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const initialized = await rpc.request('initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'startup-instructions-test', version: '1' },
  });
  rpc.notify('notifications/initialized');
  return { home, directory, initialized, write,
    tools: () => rpc.request('tools/list'),
    read: name => fs.readFileSync(path.join(directory, name), 'utf8'),
    call: (name, args = {}) => rpc.request('tools/call', { name, arguments: args }),
  };
}

for (const target of targets) {
  const options = { skip: target.command ? false : 'Set TODOBALL_MCP_BINARY to include native checks' };
  test(`${target.name}: startup instructions are short, state-independent and point to current rules`, options, async t => {
    let expected;
    for (const state of [null, stored(false), stored(true), { ...stored(false), autoCollect: undefined }]) {
      const f = await fixture(t, target, state ? { 'protocol.json': state } : {});
      const instructions = f.initialized.instructions;
      assert.ok(instructions.length <= 400, `Instructions use ${instructions.length} characters`);
      assert.match(instructions, /known_content_version/);
      assert.match(instructions, /unfinished intentions/);
      assert.match(instructions, /current user instructions > personal conventions > auto-collection switch/);
      assert.match(instructions, /read_protocol for the current switch and rules/);
      assert.doesNotMatch(instructions, /was ON|was OFF|server started/);
      if (expected !== undefined) assert.equal(instructions, expected);
      expected = instructions;
      if (state) assert.equal(f.read('protocol.json'), JSON.stringify(state));
      else assert.equal(fs.existsSync(f.directory), false);
      assert.deepEqual(fs.readdirSync(f.home), []);
    }
  });

  test(`${target.name}: discovery stays state-independent while read_protocol reports unavailable data`, options, async t => {
    for (const files of [
      { 'protocol.json': '{broken fixture' },
      { 'protocol.json': { ...stored(true), autoCollect: 'true' } },
      { '.protocol.json.icloud': 'fixture placeholder' },
    ]) {
      const f = await fixture(t, target, files);
      assert.doesNotMatch(f.initialized.instructions, /was ON|was OFF|server started/);
      assert.ok(f.initialized.instructions.length <= 400);
      const result = await f.call('read_protocol');
      assert.equal(result.isError, true);
      assert.deepEqual(fs.readdirSync(f.directory).sort(), Object.keys(files).sort());
      for (const [name, value] of Object.entries(files)) assert.equal(f.read(name), typeof value === 'string' ? value : JSON.stringify(value));
      assert.deepEqual(fs.readdirSync(f.home), []);
    }
  });

  test(`${target.name}: mid-session switch changes come from the fresh protocol, not the startup hint`, options, async t => {
    for (const enabled of [false, true]) {
      const f = await fixture(t, target, { 'protocol.json': stored(enabled) });
      const initial = (await f.call('read_protocol')).structuredContent;
      f.write('protocol.json', { ...stored(!enabled), revision: 'fixture-r2', updatedAt: 2000 });
      const changed = (await f.call('read_protocol', { known_content_version: initial.content_version })).structuredContent;
      assert.equal(changed.unchanged, false);
      assert.equal(changed.auto_collect, !enabled);
      assert.notEqual(changed.content_version, initial.content_version);
      assert.doesNotMatch(f.initialized.instructions, /was ON|was OFF|server started/);
      assert.match(changed.full_protocol, /当前对话/);
      assert.match(changed.full_protocol, /个人协作约定/);
    }
  });
}

test('native and JavaScript publish identical startup instructions and all tool descriptions', {
  skip: targets[1].command ? false : 'Set TODOBALL_MCP_BINARY to compare implementations',
}, async t => {
  for (const enabled of [false, true]) {
    const files = { 'protocol.json': stored(enabled) };
    const node = await fixture(t, targets[0], files), native = await fixture(t, targets[1], files);
    assert.equal(node.initialized.instructions, native.initialized.instructions);
    const descriptions = result => Object.fromEntries(result.tools.map(tool => [tool.name, {
      title: tool.title, description: tool.description,
      parameters: Object.fromEntries(Object.entries(tool.inputSchema.properties).map(([name, value]) => [name, value.description])),
    }]));
    assert.deepEqual(descriptions(await node.tools()), descriptions(await native.tools()));
  }
});
