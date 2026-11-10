import test from 'node:test';
import assert from 'node:assert/strict';
import { updates } from '../src/about/documents/updates.js';
import { privacy } from '../src/about/documents/privacy.js';
import { services } from '../src/about/documents/services.js';
for (const locale of ['zh', 'en']) {
  test(`${locale} update notices explain the default, timing, opt-out and manual installation`, () => {
    for (const doc of [updates, privacy, services]) {
      const text = JSON.stringify(doc[locale]);
      assert.match(text, /30/);
      assert.match(text, locale === 'zh' ? /默认开启/ : /enabled by default/);
      assert.match(text, locale === 'zh' ? /关闭/ : /turn.*off|disable/i);
      assert.match(text, locale === 'zh' ? /你.*下载.*安装/ : /you.*download.*install/i);
      assert.match(text, /GitHub/);
      assert.match(text, /IP/);
      assert.doesNotMatch(text, /没有后台.*检查|no background update check/);
    }
  });
}
