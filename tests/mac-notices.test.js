import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { documentText, getDocument } from '../src/about/catalog.js';
import { phoneMessages } from '../src/phone/messages.js';

for (const locale of ['zh', 'en']) {
  const zh = locale === 'zh';
  const privacy = documentText(getDocument('privacy', locale), locale);
  const rights = documentText(getDocument('rights', locale), locale);
  const services = documentText(getDocument('services', locale), locale);
  const phone = phoneMessages[locale];

  test(`${locale} distinguishes remembered Mac lists, pending copies and account changes from Windows selection`, () => {
    for (const text of [privacy, rights, services]) {
      assert.match(text, zh ? /Mac.*记住/ : /Mac.*remember/i);
      assert.match(text, /Windows/);
      assert.match(text, zh ? /同一.*路径.*账号|账号.*同一.*路径/ : /same path.*account|account.*same path/i);
    }
    assert.match(privacy, zh ? /手动指定.*优先/ : /manually specified.*priority/i);
    assert.match(privacy, zh ? /首次.*iCloud.*新建/ : /first use.*iCloud.*create/i);
    assert.match(privacy, zh ? /退出并重新打开/ : /quit and reopen/i);
    assert.match(privacy, zh ? /AI.*新增/ : /AI.*add/i);
    assert.match(privacy, zh ? /提醒.*加入清单/ : /reminders.*added to the list/i);
    assert.match(privacy, zh ? /编号.*内容.*清理/ : /ID.*content.*remov/i);
    assert.match(rights, /~\/\.todoball\/storage-source\.json/);
    assert.match(rights, /~\/\.todoball\/pending-captures\//);
    assert.match(rights, zh ? /备份.*待同步/ : /back.*pending/i);
    assert.doesNotMatch(phone.phoneNoCloud + phone.phoneTroubleshootingHelp, /重启 App|restart the app/i);
    assert.match(phone.phoneTroubleshootingHelp, zh ? /Mac.*本机/ : /Mac.*local/i);
  });

  test(`${locale} explains login opt-in and the limits of looking up a moved Apple reminder`, () => {
    assert.match(privacy, zh ? /开机时启动 TodoBall.*默认关闭.*启动项/ : /Open TodoBall at login.*off by default.*login item/i);
    assert.match(rights, zh ? /开机时启动 TodoBall/ : /Open TodoBall at login/);
    for (const text of [privacy, services]) {
      assert.match(text, zh ? /已配对.*编号/ : /paired.*ID/i);
      assert.match(text, zh ? /不.*其他清单.*不.*写/ : /does not.*other lists.*write/i);
    }
    assert.match(privacy, zh ? /本机.*移动记录/ : /locally.*moved/i);
    assert.match(phone.phoneBoundary, zh ? /移到.*Mac/ : /move.*Mac/i);
    assert.match(phone.phoneBoundary, zh ? /同一账户/ : /same account/i);
    assert.match(phone.phoneBoundary, zh ? /已交给 Apple.*删除.*不补/ : /handed to Apple.*deleted.*not.*repeat/i);
    assert.match(phone.phoneBoundary, zh ? /唤醒.*一次.*过期/ : /wakes.*once.*past/i);
    assert.match(phone.phoneBoundary, zh ? /标记.*编号.*时间.*手机.*各.*一次/ : /marker.*ID.*time.*phone.*both/i);
  });

  test(`${locale} static website files keep the current bundled notices and unchanged baseline date`, async () => {
    for (const id of ['privacy', 'rights', 'services', 'terms']) {
      const file = new URL(`../docs/legal/${id}.${locale}.json`, import.meta.url);
      const data = JSON.parse(await readFile(file, 'utf8'));
      assert.deepEqual(data, { version: '2026-12-08', important: false, ...getDocument(id, locale) });
    }
  });
}
