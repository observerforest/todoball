import test from 'node:test';
import assert from 'node:assert/strict';
import { newItem, NO_TAG } from '../src/core.js';
import { fillGroupInput, parseGroupInput } from '../src/todo/group-input.js';

function field(value = '') {
  return { value, dataset: {}, focus() {}, setSelectionRange() {} };
}

test('clicked group with spaces survives submission without changing text or reminder', () => {
  const input = field('写报告 #旧组 @20分钟后');
  const now = 1_800_000_000_000;
  fillGroupInput(input, '项目 甲');
  const item = newItem(parseGroupInput(input, now), now);
  assert.equal(item.tag, '项目 甲');
  assert.equal(item.text, '写报告');
  assert.equal(item.remindAt, now + 20 * 60_000);
});

test('switching clicked groups removes the whole previous prefix and retains body hashtags', () => {
  const input = field();
  fillGroupInput(input, '项目 甲');
  input.value += '阅读 #参考资料';
  fillGroupInput(input, '生活');
  assert.equal(input.value, '#生活 阅读 #参考资料');
  assert.equal(parseGroupInput(input).text, '阅读 #参考资料');
  assert.equal(parseGroupInput(input).tag, '生活');
});

test('manually editing or clearing a clicked prefix returns to ordinary input parsing', () => {
  const input = field();
  fillGroupInput(input, '项目 甲');
  assert.equal(parseGroupInput(input).text, '');
  input.value = '#新组 手动输入';
  assert.equal(parseGroupInput(input).tag, '新组');
  assert.equal(parseGroupInput(input).text, '手动输入');
  input.value = '没有分组的任务';
  assert.equal(parseGroupInput(input).tag, '其他');
  input.value = '';
  assert.equal(parseGroupInput(input).text, '');
});

test('Other clears the complete clicked group while keeping text and reminder', () => {
  const input = field('写报告 @20分钟后');
  const now = 1_800_000_000_000;
  fillGroupInput(input, '项目 甲');
  fillGroupInput(input, NO_TAG);
  assert.equal(input.value, '写报告 @20分钟后');
  assert.deepEqual(parseGroupInput(input, now), { tag: NO_TAG, text: '写报告', remindAt: now + 20 * 60_000 });
  fillGroupInput(input, '生活');
  assert.equal(input.value, '#生活 写报告 @20分钟后');
});

test('Other clears typed tags, accepts an empty draft and lets a new leading tag override it', () => {
  const input = field('#work ');
  fillGroupInput(input, NO_TAG);
  assert.equal(input.value, '');
  assert.equal(parseGroupInput(input).tag, NO_TAG);
  input.value = '#新组 手动输入';
  assert.equal(parseGroupInput(input).tag, '新组');
  fillGroupInput(input, NO_TAG);
  assert.equal(input.value, '手动输入');
});

test('clearing a selected group preserves body hashtags as task text', () => {
  const input = field();
  fillGroupInput(input, 'work');
  input.value += '阅读 #参考资料';
  fillGroupInput(input, NO_TAG);
  assert.equal(parseGroupInput(input).tag, NO_TAG);
  assert.equal(parseGroupInput(input).text, '阅读 #参考资料');
});

test('Other preserves a leading body hashtag instead of silently turning it into a group', () => {
  const input = field();
  const now = 1_800_000_000_000;
  fillGroupInput(input, 'work');
  input.value += '#参考资料 阅读 @20分钟后';
  fillGroupInput(input, NO_TAG);
  assert.deepEqual(parseGroupInput(input, now), { tag: NO_TAG, text: '#参考资料 阅读', remindAt: now + 20 * 60_000 });
  fillGroupInput(input, NO_TAG);
  assert.equal(input.value, '#参考资料 阅读 @20分钟后');
  input.value += ' 后续补充';
  assert.equal(parseGroupInput(input, now).tag, NO_TAG);
  input.value = '#新组 手动选择';
  assert.equal(parseGroupInput(input, now).tag, '新组');
});
