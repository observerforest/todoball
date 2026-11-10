import test from 'node:test';
import assert from 'node:assert/strict';
import { privacy } from '../src/about/documents/privacy.js';
import { services } from '../src/about/documents/services.js';
import { rights } from '../src/about/documents/rights.js';
import { feedbackMessages } from '../src/feedback/messages.js';

test('feedback disclosures include default opt-out, raw-message boundary, capped retention and pending deployment', () => {
  const zh = JSON.stringify(privacy.zh), en = JSON.stringify(privacy.en);
  assert.match(zh, /默认关闭/); assert.match(en, /off by default/i);
  assert.match(zh, /12 个月/); assert.match(en, /12 months/);
  assert.match(zh, /临时.*GitHub|GitHub.*临时/); assert.match(en, /temporary.*GitHub|GitHub.*temporary/i);
  assert.match(zh, /24 小时/); assert.match(en, /24 hours/);
  assert.match(zh, /恢复副本|备份/); assert.match(en, /recovery copies|backups/i);
  assert.match(zh, /尚未部署|上线前/); assert.match(en, /not yet deployed|before launch/i);
  for (const locale of ['zh', 'en']) {
    const text = JSON.stringify(rights[locale]);
    assert.match(text, locale === 'zh' ? /12 个月/ : /12 months/);
    assert.match(JSON.stringify(services[locale]), /Cloudflare/);
  }
  assert.deepEqual(Object.keys(feedbackMessages.zh).sort(), Object.keys(feedbackMessages.en).sort());
  assert.deepEqual(Object.keys(feedbackMessages.zh.errors).sort(), Object.keys(feedbackMessages.en.errors).sort());
});
