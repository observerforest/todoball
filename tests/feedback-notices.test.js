import test from 'node:test';
import assert from 'node:assert/strict';
import { privacy } from '../src/about/documents/privacy.js';
import { services } from '../src/about/documents/services.js';
import { rights } from '../src/about/documents/rights.js';
import { feedbackMessages } from '../src/feedback/messages.js';

test('feedback disclosures include default opt-out, raw-message boundary and capped retention', () => {
  const zh = JSON.stringify(privacy.zh), en = JSON.stringify(privacy.en);
  assert.match(zh, /默认关闭/); assert.match(en, /off by default/i);
  assert.match(zh, /12 个月/); assert.match(en, /12 months/);
  assert.match(zh, /临时.*GitHub|GitHub.*临时/); assert.match(en, /temporary.*GitHub|GitHub.*temporary/i);
  assert.match(zh, /24 小时/); assert.match(en, /24 hours/);
  assert.match(zh, /恢复副本|备份/); assert.match(en, /recovery copies|backups/i);
  assert.match(zh, /正式开放前/); assert.match(en, /before launch/i);
  for (const locale of ['zh', 'en']) {
    const text = JSON.stringify(rights[locale]);
    assert.match(text, locale === 'zh' ? /12 个月/ : /12 months/);
    assert.match(JSON.stringify(services[locale]), /Cloudflare/);
  }
  assert.deepEqual(Object.keys(feedbackMessages.zh).sort(), Object.keys(feedbackMessages.en).sort());
  assert.deepEqual(Object.keys(feedbackMessages.zh.errors).sort(), Object.keys(feedbackMessages.en.errors).sort());
});

test('feedback notices distinguish deployed-but-disabled intake from daily cleanup and pending mail-provider checks', () => {
  for (const [locale, patterns] of Object.entries({
    zh: [/已部署.*关闭/, /已启用每日清理/, /12:00/, /最多.*24 小时/, /北美西部/, /7 天/, /邮件内容预览.*尚未核验/],
    en: [/deployed.*disabled/i, /daily cleanup is enabled/i, /12:00/, /up to another 24 hours/i, /Western North America/i, /7 days/, /email content previews.*not yet verified/i],
  })) {
    const text = JSON.stringify(privacy[locale]);
    for (const pattern of patterns) assert.match(text, pattern);
    const serviceText = JSON.stringify(services[locale]);
    assert.match(serviceText, locale === 'zh' ? /已部署.*关闭/ : /deployed.*disabled/i);
    assert.doesNotMatch(text + serviceText, /接收(?:端|服务)尚未部署|intake service is not yet deployed/i);
  }
});
