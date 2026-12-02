import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRetentionAfterEdit, retentionFixture } from '../../tests/helpers/task-retention.js';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

const servers = [
  ['Node', process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))]],
  ['native', process.env.TODOBALL_MCP_BINARY, []],
];
const futureMessage = '这份清单来自更新版本的 TodoBall，请更新后使用。';

for (const [label, executable, args] of servers) {
  test(`${label} MCP task file compatibility`, { skip: !executable && 'Set TODOBALL_MCP_BINARY for native tests' }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-schema-'));
    const directory = path.join(root, 'data');
    fs.mkdirSync(directory);
    const tasks = path.join(directory, 'todos.json');
    const view = path.join(directory, 'TodoBall.txt');
    const rpc = createStdioClient(executable, args, {
      cwd: root, env: { ...process.env, HOME: root, USERPROFILE: root, TODOBALL_DIR: directory },
    });
    t.after(async () => {
      await rpc.close();
      fs.rmSync(root, { recursive: true, force: true });
    });
    await rpc.request('initialize', {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'schema-test', version: '1' },
    });
    rpc.notify('notifications/initialized');
    const call = (name, args) => rpc.request('tools/call', { name, arguments: args });

    const future = '{"items":[{"id":"first","text":"private future content"}],"version":2}\n';
    for (const [name, args] of Object.entries({
      list_todos: {}, add_todo: { text: 'new' }, update_todo: { id: 'first', status: 'done' },
      delete_todo: { id: 'first' }, read_protocol: {}, write_protocol: { personal_notes: 'new', expected_revision: null },
    })) {
      await t.test(`${name} reports the newer format and leaves every file intact`, async () => {
        fs.writeFileSync(tasks, future);
        fs.writeFileSync(view, 'original view');
        const result = await call(name, args);
        assert.equal(result.isError, true);
        assert.ok(result.content.some(part => part.text?.includes(futureMessage)));
        assert.doesNotMatch(JSON.stringify(result), /private future content/);
        assert.equal(fs.readFileSync(tasks, 'utf8'), future);
        assert.equal(fs.readFileSync(view, 'utf8'), 'original view');
        assert.deepEqual(fs.readdirSync(directory).sort(), ['TodoBall.txt', 'todos.json']);
      });
    }

    await t.test('recognizes the version even if future tasks have an entirely different shape', async () => {
      const raw = '{"tasksById":{},"version":10}';
      fs.writeFileSync(tasks, raw);
      const result = await call('list_todos', {});
      assert.equal(result.isError, true);
      assert.ok(result.content.some(part => part.text?.includes(futureMessage)));
      assert.equal(fs.readFileSync(tasks, 'utf8'), raw);
    });

    await t.test('prunes the whole expired deletion and preserves extensions on retained records', async () => {
      const attachment = path.join(directory, 'expired-body.txt');
      fs.writeFileSync(attachment, 'synthetic body');
      fs.writeFileSync(tasks, JSON.stringify(retentionFixture(Date.now())));
      const result = await call('update_todo', { id: 'live', text: 'after' });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      assertRetentionAfterEdit(fs.readFileSync(tasks, 'utf8'));
      assert.equal(fs.readFileSync(attachment, 'utf8'), 'synthetic body');
    });

    await t.test('updates one task and round-trips extensions on both tasks, their schedules and the root', async () => {
      const large = '123456789012345678901234567890';
      const extra = `{"deep":[null,{"$serde_json::private::Number":"literal","value":${large}}]}`;
      const schedule = `{"start":100,"end":200,"color":"rose","__proto__":${extra}}`;
      const item = id => `{"id":"${id}","text":"initial","schedule":${schedule},"extension":${extra}}`;
      const opaque = '{"otherShape":[3,4]}';
      fs.writeFileSync(tasks, `{"version":1,"extension":${extra},"items":[${item('first')},${item('second')},${opaque}]}`);
      const result = await call('update_todo', { id: 'first', text: 'updated' });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      const raw = fs.readFileSync(tasks, 'utf8');
      assert.equal(raw.split(large).length - 1, 5);
      const saved = JSON.parse(raw);
      assert.deepEqual(saved.extension, JSON.parse(extra));
      assert.ok(saved.items.some(item => JSON.stringify(item) === opaque));
      const tasksWithIds = saved.items.filter(item => item.id);
      assert.deepEqual(tasksWithIds.map(item => item.text), ['updated', 'initial']);
      for (const item of tasksWithIds) {
        assert.deepEqual(item.extension, JSON.parse(extra));
        assert.deepEqual(item.schedule, JSON.parse(schedule));
      }
    });
  });
}
