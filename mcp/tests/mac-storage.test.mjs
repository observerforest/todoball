import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

const servers = [
  ['Node', process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))]],
  ['native', process.env.TODOBALL_MCP_BINARY, []],
];
const original = JSON.stringify({ version: 1, items: [{ id: 'original', text: 'First', status: 'todo' }] });
const add = { text: 'Remember the sample', tag: 'demo', remind_at: '2032-01-03T09:20:00Z' };
const notes = { personal_notes: 'Example', expected_revision: null };

function fixture(t, command, args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-source-'));
  const base = path.join(home, 'Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents');
  const local = path.join(home, 'Library/Application Support/com.threavity.todoball/TodoBall');
  const cloud = path.join(base, 'TodoBall');
  const state = path.join(home, '.todoball');
  const marker = path.join(state, 'storage-source.json');
  const queue = path.join(state, 'pending-captures');
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, value, { mode: 0o600 });
  };
  const choose = source => write(marker, JSON.stringify({ version: 1, source }));
  const data = root => path.join(root, 'todos.json');
  const children = [];
  t.after(async () => {
    for (const rpc of children) await rpc.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const connect = async custom => {
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    delete env.TODOBALL_DIR;
    if (custom) env.TODOBALL_DIR = custom;
    const rpc = createStdioClient(command, args, { env, cwd: home });
    children.push(rpc);
    await rpc.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'source-test', version: '1' } });
    rpc.notify('notifications/initialized');
    return (name, args = {}) => rpc.request('tools/call', { name, arguments: args });
  };
  return { base, local, cloud, marker, queue, data, write, choose, connect };
}

function ok(result) {
  assert.notEqual(result.isError, true, JSON.stringify(result));
  return result.content[0].text;
}

for (const [label, command, args] of servers) {
  const scenario = (title, run) => test(label + ' Mac ' + title, { skip: process.platform !== 'darwin' || !command },
    t => run(fixture(t, command, args)));

  scenario('refuses non-integer encodings of the source version before opening either list', async f => {
    const call = await f.connect();
    for (const version of ['1.0', '1.0000000000000000000001', '1e0']) {
      f.write(f.marker, '{"version":' + version + ',"source":"local"}');
      assert.equal((await call('add_todo', add)).isError, true, version);
      assert.equal(fs.existsSync(f.local), false);
    }
  });

  scenario('refuses duplicate source keys instead of silently using the last value', async f => {
    f.write(f.marker, '{"version":1,"source":"icloud","source":"local"}');
    const call = await f.connect();
    assert.equal((await call('add_todo', add)).isError, true);
    assert.equal(fs.existsSync(f.local), false);
  });

  scenario('requires a desktop choice when cloud visibility is uncertain, then follows it without reconnecting', async f => {
    const call = await f.connect();
    const response = await call('add_todo', add);
    assert.equal(response.isError, true);
    assert.match(response.content[0].text, /TodoBall/);
    assert.equal((await call('write_protocol', notes)).isError, true);
    assert.equal(fs.existsSync(f.local), false);
    assert.equal(fs.existsSync(f.marker), false);
    f.choose('local');
    f.write(f.data(f.cloud), original);
    ok(await call('add_todo', add));
    assert.equal(JSON.parse(fs.readFileSync(f.data(f.local))).items[0].text, add.text);
    assert.equal(fs.readFileSync(f.data(f.cloud), 'utf8'), original);
  });

  scenario('does not merge or choose between two existing libraries', async f => {
    for (const directory of [f.local, f.cloud]) f.write(f.data(directory), original);
    const call = await f.connect();
    for (const [name, params] of [['list_todos', {}], ['delete_todo', { id: 'original' }], ['add_todo', add], ['write_protocol', notes]]) {
      assert.equal((await call(name, params)).isError, true, name);
    }
    assert.equal(fs.existsSync(f.marker), false);
    for (const directory of [f.local, f.cloud]) assert.equal(fs.readFileSync(f.data(directory), 'utf8'), original);
  });

  scenario('read-only calls do not create a marker, locks or empty cloud files', async f => {
    fs.mkdirSync(f.base, { recursive: true });
    const call = await f.connect();
    assert.match(ok(await call('read_protocol')), /content_version/);
    assert.match(ok(await call('list_todos')), /没有/);
    assert.equal(fs.existsSync(f.cloud), false);
    assert.equal(fs.existsSync(path.dirname(f.marker)), false);
    ok(await call('add_todo', add));
    assert.deepEqual(JSON.parse(fs.readFileSync(f.marker)), { version: 1, source: 'icloud' });
    assert.equal(JSON.parse(fs.readFileSync(f.data(f.cloud))).items[0].text, add.text);
  });

  scenario('remembers the only existing local library even if cloud is visible', async f => {
    f.write(f.data(f.local), original);
    fs.mkdirSync(f.base, { recursive: true });
    const call = await f.connect();
    assert.match(ok(await call('list_todos')), /First/);
    assert.equal(fs.existsSync(f.marker), false);
    ok(await call('add_todo', add));
    assert.deepEqual(JSON.parse(fs.readFileSync(f.marker)), { version: 1, source: 'local' });
    assert.equal(fs.existsSync(f.cloud), false);
  });

  for (const explicit of [false, true]) {
    scenario((explicit ? 'explicit' : 'remembered') + ' cloud becomes unavailable, then recovers in the same session', async f => {
      f.write(f.data(f.cloud), original);
      const call = await f.connect(explicit ? f.cloud : undefined);
      assert.match(ok(await call('list_todos')), /First/);
      assert.equal(fs.existsSync(f.marker), false);
      if (!explicit) {
        ok(await call('write_protocol', notes));
        assert.deepEqual(JSON.parse(fs.readFileSync(f.marker)), { version: 1, source: 'icloud' });
      }
      fs.renameSync(f.base, f.base + '.hidden');
      f.write(f.data(f.local), original);
      for (const [name, params] of [['list_todos', {}], ['update_todo', { id: 'original', text: 'Wrong' }],
        ['delete_todo', { id: 'original' }], ['write_protocol', notes]]) {
        assert.equal((await call(name, params)).isError, true, name);
      }
      const offline = await call('read_protocol', { known_content_version: 'stale' });
      assert.match(ok(offline), /个人约定/);
      assert.equal(offline.structuredContent, undefined);
      const saved = ok(await call('add_todo', add));
      assert.match(saved, /待同步/);
      const files = fs.readdirSync(f.queue);
      assert.equal(files.length, 1);
      const file = path.join(f.queue, files[0]);
      const item = JSON.parse(fs.readFileSync(file));
      assert.equal(files[0], item.id + '.json');
      assert.equal(item.text, add.text);
      assert.equal(item.tag, add.tag);
      assert.equal(item.remindAt, Date.parse(add.remind_at));
      assert.ok(saved.includes(item.id));
      assert.equal(fs.statSync(f.queue).mode & 0o777, 0o700);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.equal(fs.existsSync(f.base), false);
      assert.equal(fs.readFileSync(f.data(f.local), 'utf8'), original);
      fs.renameSync(f.base + '.hidden', f.base);
      assert.match(ok(await call('list_todos')), /First/);
      ok(await call('add_todo', { text: 'Next' }));
      assert.deepEqual(JSON.parse(fs.readFileSync(f.data(f.cloud))).items.map(item => item.text), ['First', 'Next']);
      assert.deepEqual(fs.readdirSync(f.queue), files);
    });
  }

  scenario('a missing cloud file and a placeholder both queue only additions', async f => {
    f.choose('icloud');
    fs.mkdirSync(f.cloud, { recursive: true });
    const call = await f.connect();
    for (const missing of [true, false]) {
      if (!missing) f.write(path.join(f.cloud, '.todos.json.icloud'), 'placeholder');
      assert.match(ok(await call('add_todo', add)), /待同步/);
      assert.equal((await call('write_protocol', notes)).isError, true);
      assert.equal(fs.existsSync(f.data(f.cloud)), false);
      assert.equal(fs.existsSync(path.join(f.cloud, 'protocol.json')), false);
    }
    assert.equal(fs.readdirSync(f.queue).length, 2);
  });

  scenario('rejects damaged markers and never redirects through links', async f => {
    f.write(f.marker, '{invalid');
    f.write(f.data(f.cloud), original);
    const call = await f.connect();
    assert.equal((await call('add_todo', add)).isError, true);
    fs.renameSync(f.marker, f.marker + '.old');
    f.write(f.marker + '.old', JSON.stringify({ version: 1, source: 'icloud' }));
    fs.symlinkSync(f.marker + '.old', f.marker);
    assert.equal((await call('add_todo', add)).isError, true);
    assert.equal(fs.readFileSync(f.data(f.cloud), 'utf8'), original);
    fs.unlinkSync(f.marker);
    f.choose('icloud');
    fs.renameSync(f.base, f.base + '.hidden');
    fs.mkdirSync(f.local, { recursive: true, mode: 0o700 });
    fs.symlinkSync(f.local, f.queue);
    assert.equal((await call('add_todo', add)).isError, true);
    assert.deepEqual(fs.readdirSync(f.local), []);
  });

  scenario('does not queue after a failed view write, corrupt data or a newer version', async f => {
    f.choose('icloud');
    const call = await f.connect();
    for (const raw of ['{', '{"version":2,"items":[]}']) {
      f.write(f.data(f.cloud), raw);
      assert.equal((await call('add_todo', add)).isError, true);
      assert.equal(fs.readFileSync(f.data(f.cloud), 'utf8'), raw);
    }
    f.write(f.data(f.cloud), original);
    fs.mkdirSync(path.join(f.cloud, 'TodoBall.txt'));
    assert.equal((await call('add_todo', add)).isError, true);
    assert.equal(fs.existsSync(f.queue), false);
    assert.equal(JSON.parse(fs.readFileSync(f.data(f.cloud))).items.length, 2);
  });
}
