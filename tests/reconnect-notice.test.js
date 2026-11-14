import test from 'node:test';
import assert from 'node:assert/strict';
import { createReconnectNotice } from '../src/updater/reconnect-notice.js';

function fixture({ version = '0.6.0-2', seen = null, failSave = false } = {}) {
  const element = () => ({ hidden: false, children: [], handlers: {}, setAttribute() {},
    append(...children) { this.children.push(...children); }, addEventListener(name, fn) { this.handlers[name] = fn; } });
  const root = element(), host = { dataset: { mode: 'collapsed' } };
  const document = { createElement: element, body: { classList: { contains: () => false } } };
  let language = 'zh'; const writes = [];
  const notice = createReconnectNotice({ root, host, document, version, currentVersion: '0.6.0-2',
    read: () => seen, save(value) { if (failSave) throw Error('quota'); seen = value; writes.push(value); },
    language: () => language, observe: () => () => {}, subscribeLanguage: () => () => {} });
  return { root, host, notice, writes, get seen() { return seen; }, language(value) { language = value; notice.refresh(); } };
}
test('a Windows upgrade notice is acknowledged only after the ordinary card becomes visible', () => {
  const f = fixture();
  assert.equal(f.root.children[0].hidden, true);
  assert.deepEqual(f.writes, []);
  f.host.dataset.mode = 'capture'; f.notice.refresh();
  assert.deepEqual(f.writes, []);
  f.host.dataset.mode = 'expanded'; f.notice.refresh();
  assert.equal(f.root.children[0].hidden, false);
  assert.deepEqual(f.writes, ['0.6.0-2']);
  assert.match(f.root.children[0].children[0].textContent, /TodoBall 已更新/);
  f.language('en');
  assert.match(f.root.children[0].children[0].textContent, /TodoBall has been updated/);
  f.root.children[0].children[1].handlers.click();
  f.notice.refresh(); assert.equal(f.root.children[0].hidden, true);
  assert.deepEqual(f.writes, ['0.6.0-2']);
});
test('fresh installation, other platforms, stale markers and already-seen versions stay silent', () => {
  for (const options of [{ version: null }, { version: '0.6.0-1' }, { seen: '0.6.0-2' }]) {
    const f = fixture(options); f.host.dataset.mode = 'expanded'; f.notice.refresh();
    assert.equal(f.root.children[0].hidden, true); assert.deepEqual(f.writes, []);
  }
});
test('after the notice has been seen, collapsing and reopening does not show it again', () => {
  const f = fixture(); f.host.dataset.mode = 'expanded'; f.notice.refresh();
  f.host.dataset.mode = 'collapsed'; f.notice.refresh();
  f.host.dataset.mode = 'expanded'; f.notice.refresh();
  assert.equal(f.root.children[0].hidden, true);
});
test('a failed preference save does not break startup or falsely persist acknowledgement', () => {
  const f = fixture({ failSave: true }); f.host.dataset.mode = 'expanded';
  assert.doesNotThrow(() => f.notice.refresh());
  assert.equal(f.root.children[0].hidden, false); assert.equal(f.seen, null);
});
