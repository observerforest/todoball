import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { documents, getDocument, documentText } from '../src/about/catalog.js';
import { publisher } from '../src/about/profile.js';
import { appVersion, licenseText } from '../src/about/generated.js';
import { aboutMessages } from '../src/about/messages.js';
import { feedbackTemplate } from '../src/about/feedback.js';
import { prepareLegal, legalFiles } from '../scripts/legal/prepare.mjs';

test('bundled version, official license and both notice exports stay in sync', async () => {
  await prepareLegal({ check: true });
  const app = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(appVersion, app.version);
  assert.equal(licenseText, await readFile(new URL('../LICENSE', import.meta.url), 'utf8'));
  assert.equal(app.license, 'Apache-2.0');
});

test('unknown notices cannot be used as local paths or remote URLs', () => {
  for (const id of ['../../todos.json', 'https://example.invalid', 'constructor', '__proto__', '']) assert.equal(getDocument(id, 'en'), null);
  assert.equal(getDocument('privacy', 'unknown'), getDocument('privacy', 'zh'));
});

test('both languages cover the same notice structure and show the effective date', () => {
  assert.deepEqual(Object.keys(aboutMessages.zh).sort(), Object.keys(aboutMessages.en).sort());
  const dateLine = { zh: '生效日期：2026-12-08', en: 'Effective date: December 8, 2026' };
  for (const document of documents) {
    assert.equal(document.zh.sections.length, document.en.sections.length, document.id);
    for (const locale of ['zh', 'en']) {
      const text = documentText(document[locale], locale);
      assert.equal(text.split('\n')[2], dateLine[locale]);
      assert.doesNotMatch(text, /上线前草稿|草稿编写日期|Pre-release draft|Draft prepared/i);
      if (document.id === 'privacy') {
        assert.ok(text.includes('https://github.com/observerforest/todoball/commits/main/docs/legal'));
        assert.ok(document[locale].sections.at(-1).paragraphs.join(' ').includes(dateLine[locale]));
      }
      assert.ok(document[locale].sections.every(section => section.title && (section.paragraphs?.length || section.items?.length)));
    }
  }
});

test('manual feedback uses only explicit version text and never reads task or device storage', () => {
  const oldStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Feedback must not read user data'); } });
  try {
    for (const locale of ['zh', 'en']) {
      const result = feedbackTemplate('0.5.0', locale);
      assert.ok(result.startsWith('TodoBall 0.5.0'));
      assert.ok(!result.includes('/Users/') && !result.includes('todos.json'));
    }
    assert.equal(publisher.email, 'lyra.opensource@tideprobe.com');
  } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: oldStorage }); }
});

test('asset generation rejects invalid versions and incomplete license inputs', () => {
  assert.throws(() => legalFiles({ version: '../private', license: licenseText }), /Invalid/);
  assert.throws(() => legalFiles({ version: '0.5.0', license: 'Apache License' }), /complete/);
});

test('static site handoff has exactly four bilingual notice pairs matching the offline documents', () => {
  const files = legalFiles({ version: appVersion, license: licenseText });
  assert.equal([...files.keys()].filter(path => path.endsWith('.json')).length, 8);
  for (const id of ['privacy', 'rights', 'services', 'terms']) for (const locale of ['zh', 'en']) {
    const data = JSON.parse(files.get(`docs/legal/${id}.${locale}.json`));
    assert.deepEqual(data, { version: '2026-12-08', important: false, ...getDocument(id, locale) });
  }
});
