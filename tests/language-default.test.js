import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

function freshLanguage({ saved = null, locales = ['en-US'], change } = {}) {
  const input = { saved, locales, change };
  const script = `
    const input = ${JSON.stringify(input)}, writes = [];
    let saved = input.saved;
    Object.defineProperty(globalThis, 'navigator', { value: { languages: input.locales, language: input.locales[0] } });
    globalThis.localStorage = { getItem: () => saved, setItem: (key, value) => { writes.push({key,value}); saved = value; } };
    const language = await import('./src/i18n/index.js');
    const initial = language.getLanguage();
    if (input.change) language.setLanguage(input.change);
    const reloaded = await import('./src/i18n/index.js?fresh');
    console.log(JSON.stringify({ initial, reloaded: reloaded.getLanguage(), writes }));
  `;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }));
}

test('first launch follows the preferred system locale without saving an explicit preference', () => {
  for (const [locale, expected] of [['zh-CN', 'zh'], ['zh-TW', 'zh'], ['ZH-hant', 'zh'], ['en-US', 'en'], ['ja-JP', 'en'], ['fr', 'en']]) {
    assert.deepEqual(freshLanguage({ locales: [locale] }), { initial: expected, reloaded: expected, writes: [] }, locale);
  }
  assert.equal(freshLanguage({ locales: ['en-GB', 'zh-CN'] }).initial, 'en');
});

test('existing explicit choices override system language and remain unchanged', () => {
  for (const [saved, locale] of [['zh', 'en-US'], ['en', 'zh-CN']]) {
    assert.deepEqual(freshLanguage({ saved, locales: [locale] }), { initial: saved, reloaded: saved, writes: [] });
  }
  assert.equal(freshLanguage({ saved: 'invalid', locales: ['en-US'] }).initial, 'en');
});

test('only a user language change is remembered across restarts', () => {
  assert.deepEqual(freshLanguage({ locales: ['en-US'], change: 'zh' }), {
    initial: 'en', reloaded: 'zh', writes: [{ key: 'todoball.language.v1', value: 'zh' }],
  });
});
