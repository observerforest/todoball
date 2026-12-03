import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionConfig, connectionGuide } from '../src/protocol/connection-guide.js';
import { fullProtocolText, protocolText } from '../src/protocol/content.js';

const sample = {
  executablePath: '/example/TodoBall.app/Contents/Resources/mcp/bin/darwin-arm64/todoball-mcp',
  dataDirectory: '/example/iCloud/TodoBall',
};
const parseExample = text => JSON.parse(text.match(/```json\n([\s\S]*?)\n```/)[1]).mcpServers['todoball'];

test('desktop handoff refuses incomplete paths and copies only the complete installed configuration', () => {
  const context = { dataDirectory: sample.dataDirectory };
  const { config, missing } = connectionConfig(context);
  assert.deepEqual(missing, ['executablePath']);
  assert.equal(config.mcpServers['todoball'].env.TODOBALL_DIR, sample.dataDirectory);
  for (const language of ['zh', 'en']) {
    assert.doesNotMatch(connectionGuide(language, context), /mcpServers/);
    const text = connectionGuide(language, sample);
    const entry = parseExample(text);
    assert.equal(entry.type, 'stdio');
    assert.equal(entry.command, sample.executablePath);
    assert.deepEqual(entry.args, []);
    assert.equal(entry.env.TODOBALL_DIR, sample.dataDirectory);
    assert.match(text, /read_protocol/);
    assert.match(text, /list_todos/);
    assert.match(text, language === 'zh' ? /~ 代表当前用户的主目录/ : /~ in the result stands for the current user’s home directory/);
    assert.match(text, language === 'zh' ? /完成配置后重启 WorkBuddy/ : /restart it after configuration/);
    assert.doesNotMatch(text, /https?:\/\/|npm ci|npm install|git clone/);
    assert.match(text, language === 'zh' ? /不要克隆仓库/ : /Do not clone repositories/);
    assert.doesNotMatch(text, /<ABSOLUTE_/);
  }
});

test('the WorkBuddy restart tip is limited to usable or preview connection guides', () => {
  for (const language of ['zh', 'en']) {
    assert.match(connectionGuide(language, { preview: true }), /WorkBuddy/);
    assert.doesNotMatch(connectionGuide(language, {}), /WorkBuddy/);
    assert.doesNotMatch(fullProtocolText(language, ''), /WorkBuddy/);
  }
});

test('actual runtime paths round-trip through JSON without shell quoting, including Windows and Markdown punctuation', () => {
  for (const context of [sample, {
    executablePath: 'C:\\Program Files\\TodoBall\\mcp\\bin\\win-x64\\todoball-mcp.exe',
    dataDirectory: '\\\\server\\share\\TodoBall',
  }, { ...sample, dataDirectory: '/example/odd "name"/```/TodoBall' }]) {
    assert.deepEqual(connectionConfig(context).missing, []);
    const text = connectionGuide('en', context);
    const entry = parseExample(text);
    assert.equal(entry.command, context.executablePath);
    assert.deepEqual(entry.args, []);
    assert.equal(entry.env.TODOBALL_DIR, context.dataDirectory);
    assert.equal((text.match(/```/g) || []).length, 2);
  }
});

test('browser preview suppresses any desktop paths and explains its separate data', () => {
  const context = { ...sample, preview: true };
  assert.equal(connectionConfig(context).missing.length, 2);
  for (const language of ['zh', 'en']) {
    const text = connectionGuide(language, context);
    assert.ok(!text.includes('/example/'));
    assert.match(text, language === 'en' ? /browser preview/ : /浏览器预览/);
    assert.match(parseExample(text).env.TODOBALL_DIR, /^<ABSOLUTE_/);
  }
});

test('relative paths, URLs and control characters cannot be presented as usable machine configuration', () => {
  for (const path of ['node', './server.mjs', '~/TodoBall', 'C:relative', 'https://example.test/mcp', '/tmp/one\ntwo', '/tmp/one\0two']) {
    const { missing } = connectionConfig({ executablePath: path, dataDirectory: path });
    assert.equal(missing.length, 2);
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
