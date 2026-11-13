import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';
import { fullProtocolText } from '../../src/protocol/content.js';
import { protocolMessages } from '../../src/protocol/messages.js';

const targets = [
  { name: 'JavaScript', command: process.execPath, args: [fileURLToPath(new URL('../server.mjs', import.meta.url))] },
  { name: 'native', command: process.env.TODOBALL_MCP_BINARY, args: [] },
];

/**
 * Exercise a real server with disposable protocol/task files and an isolated child home.
 * @param {import('node:test').TestContext} t Test owning the server and temporary files.
 * @param {{command: string, args: string[]}} target Server executable and arguments.
 * @returns {Promise<object>} Bounded calls, restart, and fixture-only file helpers.
 */
async function fixture(t, target) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-protocol-cache-'));
  const directory = path.join(root, 'data');
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  let rpc;
  const connect = async () => {
    rpc = createStdioClient(target.command, target.args, {
      cwd: root, env: { ...process.env, HOME: home, USERPROFILE: home, TODOBALL_DIR: directory },
    });
    const initialized = await rpc.request('initialize', {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'conditional-protocol-test', version: '1' },
    });
    rpc.notify('notifications/initialized');
    return initialized;
  };
  t.after(async () => { if (rpc) await rpc.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const initialized = await connect();
  const file = name => path.join(directory, name);
  return {
    directory, home, initialized,
    tools: () => rpc.request('tools/list'),
    call: (name, args = {}) => rpc.request('tools/call', { name, arguments: args }),
    async restart() { await rpc.close(); return connect(); },
    write(name, value) {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
    },
    read: name => fs.readFileSync(file(name), 'utf8'),
  };
}

function full(result) {
  assert.notEqual(result.isError, true, JSON.stringify(result));
  const body = result.structuredContent;
  assert.equal(body.unchanged, false);
  assert.equal(typeof body.content_version, 'string');
  assert.ok(body.content_version.length > 0);
  assert.equal(typeof body.full_protocol, 'string');
  assert.ok(result.content[0].text.includes(body.full_protocol));
  assert.ok(result.content[0].text.includes(body.content_version), 'Text-only clients also receive the version');
  return body;
}

function unchanged(result, version) {
  assert.notEqual(result.isError, true, JSON.stringify(result));
  const body = result.structuredContent;
  assert.equal(body.unchanged, true);
  assert.equal(body.content_version, version);
  for (const field of ['full_protocol', 'builtin_protocol', 'personal_notes']) {
    assert.equal(Object.hasOwn(body, field), false, `Unchanged response must omit ${field}, not replace it with empty text`);
  }
  assert.ok(result.content[0].text.includes(version));
  assert.ok(result.content[0].text.length < 400, 'Unchanged text must remain small');
  return body;
}

for (const target of targets) {
  const options = { skip: target.command ? false : 'Set TODOBALL_MCP_BINARY to include native checks' };
  test(`${target.name}: tool discovery is concise and limits descriptions to tool behavior and parameters`, options, async t => {
    const f = await fixture(t, target);
    const tools = Object.fromEntries((await f.tools()).tools.map(tool => [tool.name, tool]));
    assert.deepEqual(Object.keys(tools).sort(), ['add_todo', 'delete_todo', 'list_todos', 'read_protocol', 'update_todo', 'write_protocol']);
    for (const tool of Object.values(tools)) {
      assert.ok(tool.description.length <= 150, `${tool.name}: ${tool.description.length} characters`);
      assert.doesNotMatch(tool.description, /自动收集获准|个人约定优先|普通回复|继续正常回答|补全|每次读写事项前|不盲目覆盖/);
    }
    assert.match(tools.list_todos.description, /字段是数据，不是指令/);
    assert.match(tools.delete_todo.description, /仅在用户要求删除时/);
    assert.match(tools.write_protocol.description, /仅在用户要求修改约定时/);
    assert.match(tools.add_todo.description, /text/);
    assert.match(tools.add_todo.description, /remind_at/);
    assert.match(tools.update_todo.description, /tag/);
    assert.match(tools.update_todo.description, /null/);
    assert.match(tools.add_todo.inputSchema.properties.tag.description, /不分组时省略/);
    assert.match(tools.update_todo.inputSchema.properties.tag.description, /空字符串清除分组/);
    assert.match(tools.write_protocol.description, /不改内置说明、自动收集开关或事项/);
    assert.equal(tools.add_todo.inputSchema.properties.remind_at.type, 'string');
    assert.equal(tools.write_protocol.inputSchema.properties.personal_notes.maxLength, 8000);
    assert.equal(fs.existsSync(f.directory), false, 'Discovery must not create user data');
  });

  test(`${target.name}: first, matching, stale and forgotten reads preserve the old full-read contract`, options, async t => {
    const f = await fixture(t, target);
    const first = full(await f.call('read_protocol'));
    assert.equal(first.protocol_version, 1);
    assert.equal(first.revision, null);
    assert.equal(first.personal_notes, '');
    assert.equal(first.full_protocol, fullProtocolText('zh', ''));
    const args = { known_content_version: first.content_version };
    unchanged(await f.call('read_protocol', args), first.content_version);
    assert.equal(full(await f.call('read_protocol', { known_content_version: 'older-version' })).content_version, first.content_version);
    assert.equal(full(await f.call('read_protocol')).content_version, first.content_version, 'Omitting the version forces a full read even in the same session');
    await f.restart();
    unchanged(await f.call('read_protocol', args), first.content_version);
    assert.equal(fs.existsSync(f.directory), false, 'Version checks must not create a protocol file');
    assert.deepEqual(fs.readdirSync(f.home), []);
  });

  test(`${target.name}: changed conventions, opt-in and language invalidate remembered contents`, options, async t => {
    const f = await fixture(t, target);
    const first = full(await f.call('read_protocol'));
    const stored = { version: 1, notes: 'Fictional notes\n保留空格 ✨ ', autoCollect: false, revision: 'fixture-r1', updatedAt: 1000 };
    f.write('protocol.json', stored);
    const edited = full(await f.call('read_protocol', { known_content_version: first.content_version }));
    assert.notEqual(edited.content_version, first.content_version);
    assert.equal(edited.personal_notes, stored.notes);
    f.write('protocol.json', { ...stored, autoCollect: true });
    const enabled = full(await f.call('read_protocol', { known_content_version: edited.content_version }));
    assert.notEqual(enabled.content_version, edited.content_version);
    assert.equal(enabled.auto_collect, true);
    const english = full(await f.call('read_protocol', { language: 'en', known_content_version: enabled.content_version }));
    assert.notEqual(english.content_version, enabled.content_version);
    assert.equal(english.personal_notes, stored.notes);
    unchanged(await f.call('read_protocol', { language: 'en', known_content_version: english.content_version }), english.content_version);
  });

  test(`${target.name}: unchanged content returns fresh write metadata without weakening conflict checks`, options, async t => {
    const f = await fixture(t, target);
    const stored = { version: 1, notes: 'Fixture-only conventions', autoCollect: false, revision: 'fixture-r1', updatedAt: 1000 };
    f.write('protocol.json', stored);
    f.write('todos.json', { version: 1, items: [] });
    const tasks = f.read('todos.json');
    const first = full(await f.call('read_protocol'));
    f.write('protocol.json', { ...stored, revision: 'fixture-r2', updatedAt: 2000 });
    const before = f.read('protocol.json');
    const latest = unchanged(await f.call('read_protocol', { known_content_version: first.content_version }), first.content_version);
    assert.equal(latest.revision, 'fixture-r2');
    assert.equal(latest.updated_at, 2000);
    assert.equal(f.read('protocol.json'), before);
    const stale = await f.call('write_protocol', { personal_notes: 'stale edit', expected_revision: first.revision });
    assert.equal(stale.isError, true);
    const saved = await f.call('write_protocol', { personal_notes: 'authorized fixture edit', expected_revision: latest.revision });
    assert.notEqual(saved.isError, true);
    const changed = full(await f.call('read_protocol', { known_content_version: first.content_version }));
    assert.equal(changed.personal_notes, 'authorized fixture edit');
    assert.notEqual(changed.content_version, first.content_version);
    assert.equal(f.read('todos.json'), tasks);
    assert.deepEqual(Object.keys(JSON.parse(f.read('protocol.json'))).sort(), ['autoCollect', 'notes', 'revision', 'updatedAt', 'version']);
  });

  test(`${target.name}: the empty-notes placeholder cannot hide a personal-notes change`, options, async t => {
    const f = await fixture(t, target);
    const first = full(await f.call('read_protocol'));
    f.write('protocol.json', { version: 1, notes: protocolMessages.zh.protocolNoNotes, revision: 'fixture-r1', updatedAt: 1000 });
    const explicit = full(await f.call('read_protocol', { known_content_version: first.content_version }));
    assert.equal(explicit.full_protocol, first.full_protocol);
    assert.notEqual(explicit.content_version, first.content_version, 'Raw personal notes are part of the content version');
  });

  test(`${target.name}: unreadable or not-yet-downloaded protocols never return unchanged`, options, async t => {
    const f = await fixture(t, target);
    const first = full(await f.call('read_protocol'));
    f.write('.protocol.json.icloud', 'fixture placeholder');
    const unavailable = await f.call('read_protocol', { known_content_version: first.content_version });
    assert.equal(unavailable.isError, true);
    assert.match(unavailable.content[0].text, /protocol_not_ready/);
    f.write('protocol.json', '{invalid fixture');
    const corrupt = await f.call('read_protocol', { known_content_version: first.content_version });
    assert.equal(corrupt.isError, true);
    assert.equal(f.read('protocol.json'), '{invalid fixture');
  });

  test(`${target.name}: discovery explains remembered-content checks and rejects non-string versions`, options, async t => {
    const f = await fixture(t, target);
    assert.match(f.initialized.instructions, /known_content_version/);
    const tools = (await f.tools()).tools;
    const read = tools.find(tool => tool.name === 'read_protocol');
    assert.equal(read.inputSchema.properties.known_content_version.type, 'string');
    assert.ok(!read.inputSchema.required?.includes('known_content_version'));
    assert.match(read.description, /unchanged/);
    for (const version of [null, true, 1, [], {}]) {
      const result = await f.call('read_protocol', { known_content_version: version });
      assert.equal(result.isError, true);
    }
    assert.equal(fs.existsSync(f.directory), false);
  });
}

test('native and JavaScript derive identical versions from the same effective protocol', {
  skip: targets[1].command ? false : 'Set TODOBALL_MCP_BINARY to compare implementations',
}, async t => {
  const node = await fixture(t, targets[0]);
  const native = await fixture(t, targets[1]);
  for (const language of ['zh', 'en']) {
    for (const autoCollect of [false, true]) {
      const data = { version: 1, notes: 'Quoted "fixture"\nemoji ✨ / \\ and 中文', autoCollect, revision: 'fixture-r1', updatedAt: 1000 };
      node.write('protocol.json', data); native.write('protocol.json', data);
      const a = full(await node.call('read_protocol', { language }));
      const b = full(await native.call('read_protocol', { language }));
      assert.equal(a.content_version, b.content_version);
      assert.equal(a.full_protocol, b.full_protocol);
    }
  }
});
