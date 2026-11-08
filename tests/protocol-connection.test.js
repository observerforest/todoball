import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionConfig, connectionGuide } from '../src/protocol/connection-guide.js';
import { fullProtocolText, protocolText } from '../src/protocol/content.js';

const sample = {
  nodePath: '/example/bin/node',
  serverPath: '/example/Project Space/float-todo/mcp/server.mjs',
  dataDirectory: '/example/iCloud/FloatTodo',
};
const parseExample = text => JSON.parse(text.match(/```json\n([\s\S]*?)\n```/)[1]).mcpServers['float-todo'];

test('desktop handoff refuses incomplete paths and copies only the complete installed configuration', () => {
  const context = { dataDirectory: sample.dataDirectory };
  const { config, missing } = connectionConfig(context);
  assert.deepEqual(missing, ['nodePath', 'serverPath']);
  assert.equal(config.mcpServers['float-todo'].env.FLOAT_TODO_DIR, sample.dataDirectory);
  for (const language of ['zh', 'en']) {
    assert.doesNotMatch(connectionGuide(language, context), /mcpServers/);
    const text = connectionGuide(language, sample);
    const entry = parseExample(text);
    assert.equal(entry.type, 'stdio');
    assert.equal(entry.command, sample.nodePath);
    assert.equal(entry.args[0], sample.serverPath);
    assert.equal(entry.env.FLOAT_TODO_DIR, sample.dataDirectory);
    assert.match(text, /read_protocol/);
    assert.match(text, /list_todos/);
    assert.ok(!text.includes('WorkBuddy'));
    assert.doesNotMatch(text, /https?:\/\/|npm ci|npm install|git clone/);
    assert.match(text, language === 'zh' ? /不要克隆仓库/ : /Do not clone repositories/);
    assert.doesNotMatch(text, /<ABSOLUTE_/);
  }
});

test('actual runtime paths round-trip through JSON without shell quoting, including Windows and Markdown punctuation', () => {
  for (const context of [sample, {
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    serverPath: 'C:\\Users\\Example\\Project Space\\mcp\\server.mjs',
    dataDirectory: '\\\\server\\share\\FloatTodo',
  }, { ...sample, dataDirectory: '/example/odd "name"/```/FloatTodo' }]) {
    assert.deepEqual(connectionConfig(context).missing, []);
    const text = connectionGuide('en', context);
    const entry = parseExample(text);
    assert.equal(entry.command, context.nodePath);
    assert.deepEqual(entry.args, [context.serverPath]);
    assert.equal(entry.env.FLOAT_TODO_DIR, context.dataDirectory);
    assert.equal((text.match(/```/g) || []).length, 2);
  }
});

test('browser preview suppresses any desktop paths and explains its separate data', () => {
  const context = { ...sample, preview: true };
  assert.equal(connectionConfig(context).missing.length, 3);
  for (const language of ['zh', 'en']) {
    const text = connectionGuide(language, context);
    assert.ok(!text.includes('/example/'));
    assert.match(text, language === 'en' ? /browser preview/ : /浏览器预览/);
    assert.match(parseExample(text).env.FLOAT_TODO_DIR, /^<ABSOLUTE_/);
  }
});

test('relative paths, URLs and control characters cannot be presented as usable machine configuration', () => {
  for (const path of ['node', './server.mjs', '~/FloatTodo', 'C:relative', 'https://example.test/mcp', '/tmp/one\ntwo', '/tmp/one\0two']) {
    const { missing } = connectionConfig({ nodePath: path, serverPath: path, dataDirectory: path });
    assert.equal(missing.length, 3);
  }
  const guide = connectionGuide('en', sample);
  assert.match(guide, /reads only/);
  assert.match(guide, /preserving other servers/);
});

test('connected agents read only collaboration rules and saved conventions, without setup or machine paths', () => {
  const notes = 'Keep my original notes\n保留原文';
  for (const language of ['zh', 'en']) {
    const text = fullProtocolText(language, notes);
    assert.ok(text.endsWith(notes));
    assert.match(text, /write_protocol/);
    assert.match(text, /expected_revision/);
    assert.doesNotMatch(text, /mcpServers|ABSOLUTE_|npm ci|WorkBuddy/);
    assert.ok(!connectionGuide(language, sample).includes(notes));
    assert.ok(!protocolText(language).includes(notes));
  }
});
