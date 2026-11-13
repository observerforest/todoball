import test from 'node:test';
import assert from 'node:assert/strict';
import { fullProtocolText } from '../src/protocol/content.js';
import { autoCollectRule } from '../src/protocol/auto-collect-rule.js';
import { protocolMessages } from '../src/protocol/messages.js';

test('personal conventions take precedence for both collection settings in both languages', () => {
  for (const enabled of [false, true]) {
    assert.match(autoCollectRule('zh', enabled), /以个人协作约定为准/);
    assert.match(autoCollectRule('en', enabled), /if personal conventions differ, follow the personal conventions/);
    assert.doesNotMatch(autoCollectRule('zh', enabled), /此开关优先/);
    assert.doesNotMatch(autoCollectRule('en', enabled), /This switch takes precedence/);
  }
});

test('enabled collection captures explicit intent without requiring time or a separate save request', () => {
  const zh = autoCollectRule('zh', true), en = autoCollectRule('en', true);
  assert.match(zh, /我决定/);
  assert.match(zh, /没有时间就不带时间/);
  assert.match(zh, /不要为了补全信息追问/);
  assert.match(zh, /别人要做的事/);
  assert.match(en, /I’ve decided to/);
  assert.match(en, /If no time is given, leave it unset/);
  assert.match(en, /without asking questions just to fill gaps/);
  assert.match(en, /other people’s tasks/);
  assert.match(autoCollectRule('zh', false), /不要仅因对话提及事项而主动创建/);
  assert.match(autoCollectRule('en', false), /Do not create tasks merely because they are mentioned/);
});

test('the protocol keeps capture incidental, replies concise, ids hidden and tags unambiguous', () => {
  const notes = 'Fixture notes stay verbatim. 假数据。';
  const zh = fullProtocolText('zh', notes, true), en = fullProtocolText('en', notes, true);
  assert.match(zh, /不在普通回复中展示/);
  assert.match(zh, /然后继续回答用户正在讨论的内容/);
  assert.match(zh, /不复述未变化的协议/);
  assert.match(zh, /省略 tag 表示不改分组，传空字符串表示清除分组/);
  assert.match(zh, /同名标签仍是实际标签/);
  assert.match(en, /not in ordinary replies/);
  assert.match(en, /then continue answering what the user was discussing/);
  assert.match(en, /Do not repeat an unchanged protocol/);
  assert.match(en, /omit tag to leave the group unchanged, or pass an empty string to clear it/);
  assert.match(en, /explicitly requested tag with that name is still a real tag/);
  assert.ok(zh.endsWith(notes)); assert.ok(en.endsWith(notes));
});

test('the switch UI explains personal precedence rather than promising off overrides conventions', () => {
  assert.match(protocolMessages.zh.protocolAutoCollectNote, /个人协作约定优先/);
  assert.match(protocolMessages.en.protocolAutoCollectNote, /Personal conventions take precedence/);
  assert.doesNotMatch(protocolMessages.zh.protocolAutoCollectHelp, /具体事项/);
  assert.doesNotMatch(protocolMessages.en.protocolAutoCollectHelp, /concrete/);
});


test('current conversation outranks conventions and the switch, whose current rules are read before capture', () => {
  for (const enabled of [false, true]) {
    const zh = fullProtocolText('zh', '', enabled), en = fullProtocolText('en', '', enabled);
    assert.match(zh, /当前对话中用户明确说的 > 个人协作约定 > 自动收集开关/);
    assert.match(en, /current conversation > personal conventions > automatic-collection switch/);
    assert.match(zh, /先 read_protocol 查看当前开关及判断规则/);
    assert.match(en, /read_protocol for the current switch and decision rules/);
    assert.match(autoCollectRule('zh', enabled), /以用户当下说的为准/);
    assert.match(autoCollectRule('en', enabled), /current conversation override personal conventions and this switch/);
  }
});
