import test from 'node:test';
import assert from 'node:assert/strict';
import { privacy } from '../src/about/documents/privacy.js';
import { services } from '../src/about/documents/services.js';
import { rights } from '../src/about/documents/rights.js';
import { feedbackMessages } from '../src/feedback/messages.js';
import { documentText } from '../src/about/catalog.js';

test('notices describe email retention without inactive feedback forms or development progress', () => {
  for (const locale of ['zh', 'en']) {
    for (const notice of [privacy, rights]) {
      const text = documentText(notice[locale], locale);
      assert.match(text, locale === 'zh' ? /12 个月/ : /12 months/);
    }
    for (const notice of [privacy, rights, services]) {
      const text = documentText(notice[locale], locale);
      assert.doesNotMatch(text, /合成数据|临时 GitHub|接收端|启用后|应用内文字反馈|发布前仓库|synthetic data|temporary GitHub|intake service|in-app form|before publication/i);
    }
  }
  assert.deepEqual(Object.keys(feedbackMessages.zh).sort(), Object.keys(feedbackMessages.en).sort());
  assert.deepEqual(Object.keys(feedbackMessages.zh.errors).sort(), Object.keys(feedbackMessages.en.errors).sort());
});

test('privacy and Cloudflare disclosures cover on-demand notice requests, local copies and network reports', () => {
  for (const [locale, patterns] of Object.entries({
    zh: [/Cloudflare Pages/, /网络错误报告/, /保留.*待核验/, /打开.*说明/, /请求地址/, /IP 地址/, /本机/, /不.*待办/],
    en: [/Cloudflare Pages/, /network error reporting/i, /retention.*remain.*unverified/i, /open.*notice/i, /requested URL/i, /IP address/, /local/i, /no tasks|does not send.*tasks/i],
  })) {
    const cloudflare = services[locale].sections.find(section => section.title === 'Cloudflare').paragraphs.join('\n');
    for (const pattern of patterns) {
      assert.match(cloudflare, pattern);
      assert.match(documentText(privacy[locale], locale), pattern);
    }
  }
});
