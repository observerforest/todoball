import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { documents, documentText } from '../src/about/catalog.js';
import { privacy } from '../src/about/documents/privacy.js';
import { rights } from '../src/about/documents/rights.js';
import { services } from '../src/about/documents/services.js';
import { publisher, policyDraft } from '../src/about/profile.js';
import { prepareLegal } from '../scripts/legal/prepare.mjs';

const email = 'lyra.opensource@tideprobe.com';
const aliyunPrivacy = 'https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud202107091605_49213.html';

test('public legal copy identifies the individual developer without publishing a city', async () => {
  const source = await readFile(new URL('../src/about/profile.js', import.meta.url), 'utf8');
  const readme = await readFile(new URL('../docs/legal/README.md', import.meta.url), 'utf8');
  const texts = documents.flatMap(document => ['zh', 'en'].map(locale => documentText(document[locale], locale)));
  for (const text of [source, readme, ...texts]) assert.doesNotMatch(text, /上海|Shanghai/i);
  assert.equal(publisher.name, 'observerforest');
  assert.equal(publisher.email, email);
  assert.match(privacy.zh.sections[0].paragraphs.join(' '), /个人开发者 observerforest/);
  assert.match(privacy.en.sections[0].paragraphs.join(' '), /observerforest, an individual developer/);
});

for (const locale of ['zh', 'en']) {
  test(`${locale} feedback notices consistently retain messages and attachments for six months after resolution and allow earlier deletion`, () => {
    const titles = locale === 'zh'
      ? ['联系开发者和访问官网', '保留和删除', '向开发者提出请求']
      : ['Contacting the developer and visiting the website', 'Retention and deletion', 'Requests to the developer'];
    for (const [index, title] of titles.entries()) {
      const document = index < 2 ? privacy : rights;
      const section = document[locale].sections.find(item => item.title === title);
      assert.ok(section, title);
      const text = section.paragraphs.join(' ');
      if (locale === 'zh') {
        assert.match(text, /对应问题处理完成后.{0,15}6\s*个月/);
        assert.match(text, /附件/);
        assert.match(text, /删除/);
        assert.match(text, /随时.{0,15}提前删除/);
      } else {
        assert.match(text, /6 months after the corresponding issue is resolved/i);
        assert.match(text, /attachments/i);
        assert.match(text, /delet/i);
        assert.match(text, /earlier deletion at any time/i);
      }
    }
  });

  test(`${locale} identifies the receiving email provider and links its official privacy policy`, () => {
    const title = locale === 'zh' ? '联系邮箱及邮件服务' : 'Contact email and email providers';
    const text = services[locale].sections.find(section => section.title === title).paragraphs.join(' ');
    assert.ok(text.includes(email));
    assert.ok(text.includes(aliyunPrivacy));
    assert.match(text, locale === 'zh' ? /阿里云企业邮箱/ : /Alibaba Cloud Enterprise Mail/);
    assert.doesNotMatch(text, /域名本身不能确定|domain alone does not identify|receiving provider.*must be checked|收件服务商.*核对/i);
  });
}

test('confirmed mail provider and feedback retention are no longer pending launch decisions', async () => {
  const readme = await readFile(new URL('../docs/legal/README.md', import.meta.url), 'utf8');
  assert.doesNotMatch(readme, /确认反馈邮箱的实际服务商和反馈保存期限/);
  for (const locale of ['zh', 'en']) {
    assert.doesNotMatch(policyDraft.notice[locale], /反馈保存期限|feedback retention/i);
    const text = documentText(privacy[locale], locale);
    assert.doesNotMatch(text, /处理地区及反馈保留期限，需要.*确认|feedback retention must be confirmed/i);
  }
});

test('published Markdown notices match the in-app legal copy', async () => {
  await prepareLegal({ check: true });
});
