import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';
import { normalize, newItem, viewText } from '../../src/core.js';
import { fullProtocolText, protocolText } from '../../src/protocol/content.js';
import { parseProtocol } from '../../src/protocol/model.js';
import { createProtocolStore } from '../protocol-store.mjs';
import { acquireProtocolLock } from '../protocol-lock.mjs';

const executable = process.env.TODOBALL_MCP_BINARY;
const names = ['add_todo', 'delete_todo', 'list_todos', 'read_protocol', 'update_todo', 'write_protocol'];

/**
 * Start the real native server against disposable files and a child-only test home.
 * @param {import('node:test').TestContext} t Owning test; cleanup runs only after its child exits.
 * @returns {Promise<object>} Temporary paths, JSON helpers and bounded MCP client.
 */
async function fixture(t) {
  assert.ok(executable && path.isAbsolute(executable), 'TODOBALL_MCP_BINARY must be an absolute native executable path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'float native contract '));
  const home = path.join(root, 'test home');
  const directory = path.join(home, 'shared task data');
  fs.mkdirSync(home);
  const rpc = createStdioClient(executable, [], {
    cwd: root,
    // Isolate only this owned child. The test runner and user's environment are unchanged.
    env: { ...process.env, HOME: home, USERPROFILE: home, TODOBALL_DIR: directory },
  });
  t.after(async () => {
    await rpc.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const initialized = await rpc.request('initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'native-contract-test', version: '1' },
  });
  assert.equal(initialized.serverInfo.name, 'todoball');
  assert.equal(typeof initialized.protocolVersion, 'string');
  rpc.notify('notifications/initialized');
  const file = name => path.join(directory, name);
  return {
    root, home, directory, rpc, file,
    read: name => fs.readFileSync(file(name), 'utf8'),
    json: name => JSON.parse(fs.readFileSync(file(name), 'utf8')),
    write(name, value) {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
    },
    call: (name, args = {}) => rpc.request('tools/call', { name, arguments: args }),
  };
}

/**
 * Require a tool-level success without depending on SDK omission of false flags.
 * @param {Promise<object>} result Pending tools/call response.
 * @returns {Promise<object>} Successful response; includes server content in assertion failures.
 */
async function succeeds(result) {
  const value = await result;
  assert.notEqual(value.isError, true, JSON.stringify(value));
  return value;
}

/**
 * Accept either MCP tool errors or JSON-RPC validation errors, never transport failure.
 * @param {Promise<object>} result Pending invalid tools/call response.
 * @param {RegExp|null} [pattern=null] Optional expected domain error marker.
 * @returns {Promise<void>} Rejects success, timeout, unexpected process exit and non-protocol output.
 */
async function fails(result, pattern = null) {
  let response;
  try { response = await result; }
  catch (error) {
    const message = String(error.message);
    assert.match(message, /^\{"code":/, 'Expected a JSON-RPC error, not a transport failure');
    if (pattern) assert.match(message, pattern);
    return;
  }
  assert.equal(response.isError, true, JSON.stringify(response));
  if (pattern) assert.match(JSON.stringify(response), pattern);
}

test('native MCP preserves the desktop and legacy JavaScript contract', {
  skip: executable ? false : 'Set TODOBALL_MCP_BINARY to run native transport compatibility checks',
  timeout: 120_000,
}, async t => {
  await t.test('publishes six compatible tools and keeps empty reads side-effect free', async t => {
    const f = await fixture(t);
    const tools = (await f.rpc.request('tools/list')).tools;
    assert.deepEqual(tools.map(tool => tool.name).sort(), names);
    const byName = Object.fromEntries(tools.map(tool => [tool.name, tool]));
    assert.ok(byName.add_todo.inputSchema.required.includes('text'));
    assert.ok(byName.update_todo.inputSchema.required.includes('id'));
    assert.ok(byName.delete_todo.inputSchema.required.includes('id'));
    assert.equal(byName.read_protocol.annotations.readOnlyHint, true);
    assert.ok(byName.write_protocol.inputSchema.required.includes('expected_revision'));
    assert.equal(byName.write_protocol.inputSchema.properties.personal_notes.maxLength, 8000);
    assert.equal(byName.write_protocol.annotations.destructiveHint, true);
    const read = await succeeds(f.call('read_protocol'));
    assert.equal(read.structuredContent.revision, null);
    assert.equal(read.structuredContent.personal_notes, '');
    assert.equal(read.structuredContent.builtin_protocol, protocolText('zh'));
    assert.equal(read.structuredContent.full_protocol, fullProtocolText('zh', ''));
    const listed = await succeeds(f.call('list_todos'));
    assert.ok(listed.content[0].text.split('\n').includes('数据文件：' + path.join('~', 'shared task data', 'todos.json')));
    assert.ok(!listed.content[0].text.includes(f.home));
    assert.match(listed.content[0].text, /现在是 \d{4}-\d\d-\d\d \d\d:\d\d/);
    assert.equal(fs.existsSync(f.directory), false, 'Read-only connection must not create user data files');
    assert.deepEqual(fs.readdirSync(f.home), [], 'Read-only connection must not create a lock');
  });

  await t.test('rejects unsupported or misspelled tool arguments without creating or changing data', async t => {
    const f = await fixture(t);
    const schedule = { start: 1_900_000_000_000, end: 1_900_003_600_000, color: 'blue' };
    await fails(f.call('add_todo', { text: 'unsupported schedule', schedule }));
    await fails(f.call('add_todo', { text: 'misspelled reminder', remindAt: '2030-01-02T09:45' }));
    await fails(f.call('list_todos', { status: 'all', limit: 10 }));
    await fails(f.call('read_protocol', { language: 'en', debug: true }));
    await fails(f.call('write_protocol', { personal_notes: 'not a valid write', expected_revision: null, replace: true }));
    assert.equal(fs.existsSync(f.directory), false, 'Rejected arguments must not create a new data directory');

    const item = { ...newItem({ text: 'existing task' }), id: 'strict-arguments-fixture' };
    f.write('todos.json', { version: 1, items: [item] });
    f.write('protocol.json', { version: 1, notes: 'existing conventions', revision: 'strict-arguments-revision', updatedAt: Date.now() });
    const taskBytes = f.read('todos.json');
    const protocolBytes = f.read('protocol.json');
    await fails(f.call('add_todo', { text: 'unsupported schedule', schedule }));
    await fails(f.call('update_todo', { id: item.id, schedule }));
    await fails(f.call('update_todo', { id: item.id, remindAt: null }));
    await fails(f.call('delete_todo', { id: item.id, force: true }));
    await fails(f.call('list_todos', { status: 'all', limit: 10 }));
    await fails(f.call('read_protocol', { language: 'zh', debug: true }));
    await fails(f.call('write_protocol', { personal_notes: 'must not overwrite', expected_revision: 'strict-arguments-revision', replace: true }));
    assert.equal(f.read('todos.json'), taskBytes);
    assert.equal(f.read('protocol.json'), protocolBytes);
    assert.deepEqual(fs.readdirSync(f.directory).sort(), ['protocol.json', 'todos.json']);
  });

  await t.test('writes integer timestamp tokens for existing and newly added tasks', async t => {
    const f = await fixture(t);
    f.write('todos.json', `{"version":1,"items":[
      {"id":"integer","text":"existing integer","createdAt":1800000000000,"updatedAt":1800000000001,"remindAt":1800000000002},
      {"id":"legacy","text":"legacy integral float","createdAt":1800000000000.0,"updatedAt":1800000000001.0,"remindAt":1800000000002.0}
    ]}`);
    await succeeds(f.call('add_todo', { text: 'new reminder', remind_at: '2030-01-02T09:45' }));
    const raw = f.read('todos.json');
    const fields = [...raw.matchAll(/"(createdAt|updatedAt|remindAt)"\s*:\s*([^,\s}]+)/g)];
    assert.equal(fields.length, 9, 'Check every timestamp of all three tasks in the actual saved text');
    for (const [, field, token] of fields) {
      assert.match(token, /^-?\d+$/, `${field} must be an integer JSON token, not merely an equal JS number: ${token}`);
    }
    assert.equal(f.json('todos.json').items.find(item => item.id === 'legacy').remindAt, 1_800_000_000_002);
  });

  await t.test('adds, edits, filters and deletes tasks in the same desktop file format', async t => {
    const f = await fixture(t);
    const reminder = new Date(2030, 0, 2, 9, 45);
    const localTime = '2030-01-02T09:45';
    await succeeds(f.call('add_todo', { text: '  验证普通任务  ', tag: '#项目 甲', remind_at: localTime }));
    let data = f.json('todos.json');
    const created = data.items[0];
    assert.equal(data.version, 1);
    assert.equal(created.text, '验证普通任务');
    assert.equal(created.tag, '项目 甲');
    assert.equal(created.remindAt, reminder.getTime());
    assert.equal(created.status, 'todo');
    assert.equal(created.notified, false);
    assert.equal(created.deleted, false);
    assert.equal(typeof created.id, 'string');
    assert.ok(Number.isSafeInteger(created.createdAt) && created.createdAt > 0);
    assert.deepEqual(normalize(data), data, 'Native writes must be readable without changes by desktop normalize');

    const stamp = Date.now() - 1000;
    const make = (id, status) => ({ ...newItem({ text: `${status} fixture` }, stamp), id, status });
    data.items.push(make('pending-fixture', 'pending'), make('done-fixture', 'done'), make('cancelled-fixture', 'cancelled'));
    f.write('todos.json', data);
    const active = (await succeeds(f.call('list_todos'))).content[0].text;
    assert.ok(active.includes(`[${created.id}]`) && active.includes('[pending-fixture]'));
    assert.ok(!active.includes('[done-fixture]') && !active.includes('[cancelled-fixture]'));
    const all = (await succeeds(f.call('list_todos', { status: 'all' }))).content[0].text;
    assert.ok(all.includes('[done-fixture]') && all.includes('[cancelled-fixture]'));
    const done = (await succeeds(f.call('list_todos', { status: 'done' }))).content[0].text;
    assert.ok(done.includes('[done-fixture]') && !done.includes(`[${created.id}]`));

    await succeeds(f.call('update_todo', { id: created.id, text: '修改后的事项', tag: '', status: 'pending', remind_at: null }));
    const updated = f.json('todos.json').items.find(item => item.id === created.id);
    assert.equal(updated.text, '修改后的事项');
    assert.equal(updated.tag, '其他');
    assert.equal(updated.status, 'pending');
    assert.equal(updated.remindAt, null);
    assert.ok(updated.updatedAt > created.updatedAt);
    const saved = f.json('todos.json');
    const withoutHeader = text => text.split('\n').slice(1).join('\n');
    assert.equal(withoutHeader(f.read('TodoBall.txt')), withoutHeader(viewText(saved)));
    await succeeds(f.call('delete_todo', { id: created.id }));
    assert.equal(f.json('todos.json').items.find(item => item.id === created.id).deleted, true);
    assert.ok(!(await succeeds(f.call('list_todos', { status: 'all' }))).content[0].text.includes(`[${created.id}]`));
    const before = f.read('todos.json');
    await fails(f.call('update_todo', { id: created.id, text: '不能复活已删事项' }));
    await fails(f.call('add_todo', { text: '无效时间', remind_at: 'not-a-date' }));
    await fails(f.call('update_todo', { id: 'pending-fixture', status: 'unknown' }));
    assert.equal(f.read('todos.json'), before);
  });

  await t.test('retains schedules and Apple linkage while clearing stale phone reminder times', async t => {
    const f = await fixture(t);
    const now = Date.now();
    const schedule = { start: now + 3_600_000, end: now + 7_200_000, color: 'sage' };
    const seed = { ...newItem({ text: '已有日程', remindAt: now + 60_000, schedule }, now), id: 'planned', notified: true, appleReminder: true, phoneReminderAt: now + 60_000 };
    f.write('todos.json', { version: 1, items: [seed] });
    await succeeds(f.call('update_todo', { id: 'planned', text: '改文字保留关联' }));
    let item = f.json('todos.json').items[0];
    assert.deepEqual(item.schedule, schedule);
    assert.equal(item.appleReminder, true);
    assert.equal(item.phoneReminderAt, seed.phoneReminderAt);
    assert.equal(item.notified, true);
    await succeeds(f.call('update_todo', { id: 'planned', remind_at: '2030-01-02T10:00:00+08:00' }));
    item = f.json('todos.json').items[0];
    assert.equal(item.remindAt, Date.parse('2030-01-02T10:00:00+08:00'));
    assert.equal(item.notified, false);
    assert.equal(item.appleReminder, true);
    assert.deepEqual(item.schedule, schedule);
    assert.equal(Object.hasOwn(item, 'phoneReminderAt'), false);
    for (const mutation of [{ status: 'done' }, { status: 'cancelled' }, { remind_at: null }]) {
      f.write('todos.json', { version: 1, items: [seed] });
      await succeeds(f.call('update_todo', { id: 'planned', ...mutation }));
      item = f.json('todos.json').items[0];
      assert.equal(Object.hasOwn(item, 'phoneReminderAt'), false);
      assert.equal(item.appleReminder, true);
      assert.deepEqual(item.schedule, schedule);
    }
    f.write('todos.json', { version: 1, items: [seed] });
    await succeeds(f.call('delete_todo', { id: 'planned' }));
    item = f.json('todos.json').items[0];
    assert.equal(item.deleted, true);
    assert.equal(Object.hasOwn(item, 'phoneReminderAt'), false);
  });

  await t.test('keeps the newest shared record and only expires old deletion tombstones', async t => {
    const f = await fixture(t);
    const now = Date.now();
    const base = { ...newItem({ text: 'older shared copy' }, now - 5000), id: 'shared-record' };
    const newer = { ...base, text: 'newer shared copy', updatedAt: now - 1000 };
    const recent = { ...base, id: 'recent-deletion', deleted: true, updatedAt: now - 1000 };
    const expired = { ...base, id: 'expired-deletion', deleted: true, updatedAt: now - 31 * 86_400_000 };
    f.write('todos.json', { version: 1, items: [base, newer, recent, expired] });
    await succeeds(f.call('add_todo', { text: 'trigger shared merge' }));
    const merged = f.json('todos.json');
    assert.equal(merged.items.filter(item => item.id === base.id).length, 1);
    assert.equal(merged.items.find(item => item.id === base.id).text, newer.text);
    assert.ok(merged.items.some(item => item.id === recent.id && item.deleted));
    assert.ok(!merged.items.some(item => item.id === expired.id));
    // Simulate a desktop save after the MCP connection is already open.
    merged.items.find(item => item.id === base.id).text = 'latest desktop text';
    merged.items.find(item => item.id === base.id).updatedAt = now + 1000;
    f.write('todos.json', merged);
    await succeeds(f.call('update_todo', { id: base.id, tag: 'changed group only' }));
    const updated = f.json('todos.json').items.find(item => item.id === base.id);
    assert.equal(updated.text, 'latest desktop text');
    assert.equal(updated.tag, 'changed group only');
    assert.ok(updated.updatedAt > now + 1000);
  });

  await t.test('shares protocol text, revisions and locks with the existing JavaScript store', async t => {
    const f = await fixture(t);
    const lock = path.join(f.home, '.todoball', 'locks', 'protocol');
    const legacy = createProtocolStore(f.directory, lock);
    const notes = '  上午专注\nKeep these words unchanged ✨\n';
    const first = legacy.write(notes, null);
    for (const language of ['zh', 'en']) {
      const read = await succeeds(f.call('read_protocol', { language }));
      const body = read.structuredContent;
      assert.equal(body.protocol_version, 1);
      assert.equal(body.personal_notes, notes);
      assert.equal(body.revision, first.revision);
      assert.equal(body.updated_at, first.updatedAt);
      assert.equal(body.builtin_protocol, protocolText(language));
      assert.equal(body.full_protocol, fullProtocolText(language, notes));
    }
    const release = acquireProtocolLock(lock);
    try {
      await fails(f.call('write_protocol', { personal_notes: 'must not overwrite a locked file', expected_revision: first.revision }), /protocol_busy/);
      assert.equal(legacy.read().revision, first.revision);
    } finally { release(); }
    const updated = await succeeds(f.call('write_protocol', { personal_notes: '原生写入 👋', expected_revision: first.revision }));
    assert.notEqual(updated.structuredContent.revision, first.revision);
    assert.equal(legacy.read().notes, '原生写入 👋');
    assert.equal(legacy.read().revision, updated.structuredContent.revision);
    const before = f.read('protocol.json');
    await fails(f.call('write_protocol', { personal_notes: 'stale overwrite', expected_revision: first.revision }), /protocol_conflict/);
    await fails(f.call('write_protocol', { personal_notes: 'missing expected_revision' }));
    assert.equal(f.read('protocol.json'), before);
    assert.deepEqual(fs.readdirSync(path.dirname(lock)), [], 'No lock or candidate files remain after writes');
    const next = legacy.write('JavaScript still interoperates', updated.structuredContent.revision);
    assert.equal((await succeeds(f.call('read_protocol'))).structuredContent.revision, next.revision);
  });

  await t.test('enforces UTF-16 note limits, reads legacy notes and supports explicit clearing', async t => {
    const f = await fixture(t);
    await fails(f.call('write_protocol', { personal_notes: 'missing revision' }));
    assert.equal(fs.existsSync(f.file('protocol.json')), false);
    const notes = '😀'.repeat(4000);
    const written = await succeeds(f.call('write_protocol', { personal_notes: notes, expected_revision: null }));
    const revision = written.structuredContent.revision;
    assert.equal(parseProtocol(f.read('protocol.json')).notes, notes);
    const before = f.read('protocol.json');
    await fails(f.call('write_protocol', { personal_notes: `${notes}x`, expected_revision: revision }));
    await fails(f.call('write_protocol', { personal_notes: '😀'.repeat(4001), expected_revision: revision }));
    assert.equal(f.read('protocol.json'), before);
    const legacy = { version: 1, notes: '旧'.repeat(16000), revision: 'legacy-revision', updatedAt: Date.now() };
    f.write('protocol.json', legacy);
    const read = await succeeds(f.call('read_protocol'));
    assert.equal(read.structuredContent.personal_notes, legacy.notes);
    const cleared = await succeeds(f.call('write_protocol', { personal_notes: '', expected_revision: legacy.revision }));
    assert.equal(cleared.structuredContent.personal_notes, '');
    assert.equal(parseProtocol(f.read('protocol.json')).notes, '');
  });

  await t.test('corrupt data and unhydrated iCloud files are never treated as empty writable stores', async t => {
    const f = await fixture(t);
    f.write('todos.json', '{"version":1,"items":[');
    const taskBytes = f.read('todos.json');
    await fails(f.call('list_todos'));
    await fails(f.call('add_todo', { text: 'must not replace corrupt data' }));
    assert.equal(f.read('todos.json'), taskBytes);
    f.write('protocol.json', '{"version":1');
    const protocolBytes = f.read('protocol.json');
    await fails(f.call('read_protocol'));
    await fails(f.call('write_protocol', { personal_notes: 'must not replace corrupt notes', expected_revision: null }));
    assert.equal(f.read('protocol.json'), protocolBytes);
    fs.unlinkSync(f.file('todos.json'));
    fs.unlinkSync(f.file('protocol.json'));
    f.write('.todos.json.icloud', 'temporary placeholder fixture');
    f.write('.protocol.json.icloud', 'temporary placeholder fixture');
    await fails(f.call('list_todos'));
    await fails(f.call('add_todo', { text: 'must not replace cloud tasks' }));
    await fails(f.call('read_protocol'), /protocol_not_ready/);
    await fails(f.call('write_protocol', { personal_notes: 'must not replace cloud notes', expected_revision: null }), /protocol_not_ready/);
    assert.equal(fs.existsSync(f.file('todos.json')), false);
    assert.equal(fs.existsSync(f.file('protocol.json')), false);
    assert.deepEqual(fs.readdirSync(f.directory).sort(), ['.protocol.json.icloud', '.todos.json.icloud']);
  });
});
