import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStdioClient } from '../../scripts/mcp/stdio-client.mjs';

test('real MCP transport reads and writes conventions, rejects stale writes and keeps tasks untouched', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'float-mcp-protocol-'));
  const tasks = JSON.stringify({ version: 1, items: [] });
  fs.writeFileSync(path.join(dir, 'todos.json'), tasks);
  const rpc = createStdioClient(process.execPath,
    [fileURLToPath(new URL('../server.mjs', import.meta.url))], { env: { ...process.env, FLOAT_TODO_DIR: dir } });
  t.after(async () => { await rpc.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await rpc.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'protocol-test', version: '1' } });
  rpc.notify('notifications/initialized');
  const client = {
    listTools: () => rpc.request('tools/list'),
    callTool: params => rpc.request('tools/call', params),
  };
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['read_protocol', 'write_protocol', 'list_todos', 'add_todo', 'update_todo', 'delete_todo'].sort());
  assert.equal(tools.find(tool => tool.name === 'read_protocol').annotations.readOnlyHint, true);
  assert.ok(tools.find(tool => tool.name === 'write_protocol').inputSchema.required.includes('expected_revision'));
  assert.equal(tools.find(tool => tool.name === 'write_protocol').inputSchema.properties.personal_notes.maxLength, 8000);
  const initial = await client.callTool({ name: 'read_protocol', arguments: {} });
  assert.equal(initial.structuredContent.revision, null);
  const initialGuide = initial.structuredContent.builtin_protocol;
  assert.doesNotMatch(initialGuide, /mcpServers|ABSOLUTE_|npm ci|WorkBuddy/);
  assert.deepEqual(fs.readdirSync(dir), ['todos.json']);
  const notes = '上午专注\nDo not translate my conventions ✨';
  const saved = await client.callTool({ name: 'write_protocol', arguments: { personal_notes: notes, expected_revision: null } });
  assert.equal(saved.isError, undefined);
  const revision = saved.structuredContent.revision;
  const read = await client.callTool({ name: 'read_protocol', arguments: { language: 'en' } });
  assert.equal(read.structuredContent.personal_notes, notes);
  assert.match(read.structuredContent.builtin_protocol, /Agent protocol/);
  assert.ok(read.structuredContent.full_protocol.endsWith(notes));
  assert.doesNotMatch(read.structuredContent.full_protocol, /First MCP connection|mcpServers/);
  assert.equal(parseProtocolFile().notes, notes);
  const conflict = await client.callTool({ name: 'write_protocol', arguments: { personal_notes: 'bad overwrite', expected_revision: null } });
  assert.equal(conflict.isError, true);
  assert.match(conflict.content[0].text, /protocol_conflict/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'protocol.json'), 'utf8')).notes, notes);
  const cleared = await client.callTool({ name: 'write_protocol', arguments: { personal_notes: '', expected_revision: revision } });
  assert.equal(cleared.structuredContent.personal_notes, '');
  const boundary = await client.callTool({ name: 'write_protocol', arguments: {
    personal_notes: 'a'.repeat(8000), expected_revision: cleared.structuredContent.revision,
  } });
  assert.equal(boundary.isError, undefined);
  const rejected = await client.callTool({ name: 'write_protocol', arguments: {
    personal_notes: 'a'.repeat(8001), expected_revision: boundary.structuredContent.revision,
  } });
  assert.equal(rejected.isError, true);
  assert.equal(parseProtocolFile().notes.length, 8000);
  const legacy = { ...parseProtocolFile(), notes: '旧'.repeat(16000) };
  fs.writeFileSync(path.join(dir, 'protocol.json'), JSON.stringify(legacy));
  const legacyRead = await client.callTool({ name: 'read_protocol', arguments: {} });
  assert.equal(legacyRead.structuredContent.personal_notes, legacy.notes);
  const shortened = await client.callTool({ name: 'write_protocol', arguments: {
    personal_notes: '精简后的约定', expected_revision: legacyRead.structuredContent.revision,
  } });
  assert.equal(shortened.isError, undefined);
  assert.equal(parseProtocolFile().notes, '精简后的约定');
  assert.equal(fs.readFileSync(path.join(dir, 'todos.json'), 'utf8'), tasks);

  function parseProtocolFile() { return JSON.parse(fs.readFileSync(path.join(dir, 'protocol.json'), 'utf8')); }
});
