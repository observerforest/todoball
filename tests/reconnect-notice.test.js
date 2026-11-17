import test from 'node:test';
import assert from 'node:assert/strict';
import { createReconnectNotice } from '../src/updater/reconnect-notice.js';

const firstId = '0123456789abcdef0123456789abcdef';
const secondId = 'fedcba9876543210fedcba9876543210';
const installed = (overrides = {}) => ({ version: '0.6.0-6', installId: firstId, terminatedCount: 1, parentNames: ['WorkBuddy.exe'], ...overrides });
function fixture({ marker = installed(), seen = null, failSave = false, hidden = false } = {}) {
  const element = () => ({ hidden: false, children: [], handlers: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; },
    append(...children) { this.children.push(...children); }, addEventListener(name, fn) { this.handlers[name] = fn; } });
  const root = element(), host = { dataset: { mode: 'collapsed' } }, listeners = new Map();
  let ghost = false, unobserved = false, unsubscribed = false;
  const document = { hidden, createElement: element, body: { classList: { contains: () => ghost } },
    addEventListener(name, fn) { listeners.set(name, fn); }, removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); } };
  let language = 'zh'; const writes = [];
  const notice = createReconnectNotice({ root, host, document, marker, currentVersion: '0.6.0-6',
    read: () => seen, save(value) { if (failSave) throw Error('quota'); seen = value; writes.push(value); },
    language: () => language, observe: () => () => { unobserved = true; }, subscribeLanguage: () => () => { unsubscribed = true; } });
  const banner = root.children[0];
  return { root, host, document, notice, banner, writes, get seen() { return seen; }, get text() { return banner.children[0].textContent; },
    open() { host.dataset.mode = 'expanded'; notice.refresh(); },
    close() { banner.children[1].handlers.click(); },
    ghost(value) { ghost = value; notice.refresh(); },
    visibility(value) { document.hidden = value; listeners.get('visibilitychange')?.(); },
    language(value) { language = value; notice.refresh(); },
    disposed() { return unobserved && unsubscribed && !listeners.has('visibilitychange'); } };
}

test('an actual disconnection names its parent and is acknowledged only on explicit dismissal', () => {
  const f = fixture();
  assert.equal(f.banner.hidden, true); assert.deepEqual(f.writes, []);
  f.open();
  assert.equal(f.banner.hidden, false);
  assert.equal(f.text, '更新时断开了 WorkBuddy 和 TodoBall 的连接，请重启 WorkBuddy。');
  assert.deepEqual(f.writes, [], 'painting a banner is not an acknowledgement');
  f.language('en');
  assert.equal(f.text, 'The update disconnected WorkBuddy from TodoBall. Please restart WorkBuddy.');
  f.close(); f.notice.refresh();
  assert.equal(f.banner.hidden, true); assert.deepEqual(f.writes, [firstId]);
  f.close(); assert.deepEqual(f.writes, [firstId], 'a repeated click must not write again');
});

test('a hidden first expansion neither consumes nor acknowledges the installation event', () => {
  const f = fixture({ hidden: true }); f.open();
  assert.equal(f.banner.hidden, true); assert.deepEqual(f.writes, []);
  f.host.dataset.mode = 'collapsed'; f.notice.refresh();
  f.visibility(false); f.open();
  assert.equal(f.banner.hidden, false); assert.deepEqual(f.writes, []);
});

test('collapsing, minimizing, morphing and ghost mode merely defer an unread notice', () => {
  const f = fixture(); f.open();
  for (const mode of ['collapsed', 'capture']) {
    f.host.dataset.mode = mode; f.notice.refresh(); assert.equal(f.banner.hidden, true);
    f.open(); assert.equal(f.banner.hidden, false);
  }
  for (const key of ['busy', 'minimized']) {
    f.host.dataset[key] = 'true'; f.notice.refresh(); assert.equal(f.banner.hidden, true);
    delete f.host.dataset[key]; f.notice.refresh(); assert.equal(f.banner.hidden, false);
  }
  f.ghost(true); assert.equal(f.banner.hidden, true);
  f.ghost(false); assert.equal(f.banner.hidden, false);
  f.visibility(true); assert.equal(f.banner.hidden, true);
  f.visibility(false); assert.equal(f.banner.hidden, false);
  assert.deepEqual(f.writes, []);
});

test('another installation of the same version is a new notice; old version acknowledgement is not migrated', () => {
  for (const seen of [secondId, '0.6.0-6']) {
    const f = fixture({ seen }); f.open(); assert.equal(f.banner.hidden, false);
  }
  const f = fixture({ seen: firstId }); f.open();
  assert.equal(f.banner.hidden, true); assert.deepEqual(f.writes, []);
});

test('fresh installs, other platforms, legacy markers, stale versions and invalid reports stay silent', () => {
  for (const marker of [null, { version: '0.6.0-6' }, installed({ terminatedCount: 0, parentNames: [] }),
    installed({ version: '0.6.0-5' }), installed({ installId: '' }), installed({ terminatedCount: 65 }),
    installed({ terminatedCount: 1.5 }), installed({ parentNames: [] }), installed({ parentNames: 'WorkBuddy.exe' })]) {
    const f = fixture({ marker }); f.open(); assert.equal(f.banner.hidden, true); assert.deepEqual(f.writes, []);
  }
});

test('multiple named parents are deduplicated in both languages', () => {
  const f = fixture({ marker: installed({ terminatedCount: 3, parentNames: ['WorkBuddy.exe', 'Cursor.exe', 'workbuddy.EXE'] }) });
  f.open(); assert.equal(f.text, '更新时断开了 WorkBuddy、Cursor 和 TodoBall 的连接，请重启 WorkBuddy、Cursor。');
  f.language('en'); assert.equal(f.text, 'The update disconnected WorkBuddy and Cursor from TodoBall. Please restart WorkBuddy and Cursor.');
});

test('missing names, wrapper processes and unsafe names use an honest generic notice', () => {
  for (const parentNames of [[null], ['WorkBuddy.exe', null], ['node.exe'], ['cmd.exe'], ['powershell.exe'], ['pwsh.exe'],
    ['C:\\private\\WorkBuddy.exe'], ['bad\nname.exe'], ['<img>.exe']]) {
    const f = fixture({ marker: installed({ terminatedCount: parentNames.length, parentNames }) }); f.open();
    assert.equal(f.banner.hidden, false);
    assert.equal(f.text, '更新时断开了 Agent 客户端和 TodoBall 的连接，请重启相应客户端。');
    f.language('en'); assert.equal(f.text, 'The update disconnected your agent clients from TodoBall. Please restart the affected clients.');
  }
});

test('a failed acknowledgement save dismisses this instance without claiming persistence', () => {
  const f = fixture({ failSave: true }); f.open();
  assert.doesNotThrow(() => f.close());
  assert.equal(f.banner.hidden, true); assert.equal(f.seen, null); assert.deepEqual(f.writes, []);
  const next = fixture({ seen: f.seen }); next.open(); assert.equal(next.banner.hidden, false);
});

test('disposing the notice releases visibility and language observers', () => {
  const f = fixture(); f.notice.dispose(); assert.equal(f.disposed(), true);
});
