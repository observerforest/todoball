import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace } from '../src/workspace.js';
import { navigationDate } from '../src/navigation/date-label.js';

function fixture(t) {
  const previous = globalThis.document, handlers = {}, elements = {}, shown = [];
  let focused = '';
  const element = id => elements[id] ||= {
    id, hidden: true, inert: false, handlers: {}, attributes: {}, controls: [], tabIndex: 0,
    addEventListener(type, handler) { this.handlers[type] = handler; },
    setAttribute(key, value) { this.attributes[key] = value; },
    focus() { focused = id; document.activeElement = this; },
    querySelectorAll() { return this.controls; },
    contains(target) { return target === this || this.controls.includes(target); },
    getClientRects() { return [{}]; },
  };
  const close = element('close');
  globalThis.document = {
    getElementById: element, activeElement: null,
    querySelectorAll: () => [close],
    addEventListener(type, handler) { handlers[type] = handler; },
  };
  t.after(() => { globalThis.document = previous; });
  const names = ['todo', 'schedule', 'timer', 'protocol', 'settings'];
  const workspace = createWorkspace(Object.fromEntries(names.map(name => [name, () => { focused = name; }])), {
    onShow(name) { assert.equal(element(`${name}-page`).hidden, false); shown.push(name); },
  });
  return { workspace, element, handlers, close, shown, focused: () => focused };
}

test('schedule is default; two base tabs support keys and overlays return to their base', t => {
  const f = fixture(t), { workspace, element } = f;
  assert.equal(workspace.basePage(), 'schedule');
  element('schedule-tab').handlers.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(workspace.basePage(), 'todo');
  assert.equal(f.focused(), 'todo-tab');
  element('settings-tab').handlers.click();
  assert.equal(element('workspace-base').inert, true);
  assert.equal(element('settings-page').hidden, false);
  assert.equal(element('timer-page').hidden, true);
  const draft = { text: 'unsaved draft' };
  element('settings-page').draft = draft;
  f.close.handlers.click();
  assert.equal(element('settings-page').hidden, true);
  assert.equal(element('workspace-base').inert, false);
  assert.equal(workspace.basePage(), 'todo');
  assert.equal(f.focused(), 'more');
  workspace.show('settings');
  assert.equal(element('settings-page').draft, draft);
  workspace.show('schedule');
  assert.equal(element('settings-overlay').hidden, true);
  assert.equal(element('schedule-page').hidden, false);
});

test('overlay visibility and ghost fallback do not leave hidden focus or timer pages active', t => {
  const { workspace, element } = fixture(t);
  workspace.show('timer');
  assert.equal(element('timer-overlay').hidden, false);
  workspace.show('protocol');
  assert.equal(element('timer-page').hidden, true);
  assert.equal(element('protocol-page').hidden, false);
  assert.equal(workspace.prepareGhost(), true);
  assert.equal(workspace.basePage(), 'todo');
  assert.equal(element('protocol-overlay').hidden, true);
  assert.equal(element('workspace-base').inert, false);
  assert.equal(workspace.prepareGhost(), false);
});

test('Escape first dismisses an open menu; Tab stays inside the visible overlay', t => {
  const { workspace, element, handlers } = fixture(t);
  element('more-menu').controls = [element('settings-tab')];
  element('more').handlers.click();
  assert.equal(element('more-menu').hidden, false);
  assert.equal(workspace.dismiss(), true);
  assert.equal(workspace.basePage(), 'schedule');
  assert.equal(workspace.dismiss(), false);
  workspace.show('settings');
  const first = element('first'), last = element('last');
  element('settings-overlay').controls = [first, last];
  first.focus();
  let prevented = false;
  handlers.keydown({ key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(document.activeElement, last);
  handlers.keydown({ key: 'Tab', preventDefault() {} });
  assert.equal(document.activeElement, first);
});

test('headings distinguish adjacent calendar dates across month and year boundaries', () => {
  const now = new Date(2026, 11, 31, 12).getTime();
  assert.equal(navigationDate('2026-12-31', 'zh', now).key, 'todayTitle');
  assert.match(navigationDate('2026-12-31', 'zh', now).detail, /12月31日\s+星期四/);
  assert.equal(navigationDate('2027-01-01', 'zh', now).key, 'tomorrowTitle');
  assert.equal(navigationDate('2026-12-30', 'en', now).key, 'yesterdayTitle');
  assert.equal(navigationDate('2027-01-04', 'zh', now).key, null);
});

test('absolute headings do not repeat the calendar date in the supporting detail', () => {
  const now = new Date(2026, 10, 10, 12).getTime();
  for (const language of ['zh', 'en']) {
    const label = navigationDate('2026-11-12', language, now);
    assert.equal(label.key, null);
    assert.ok(label.date);
    assert.ok(!label.detail.includes(label.date), 'the title already supplies the month and day');
    assert.equal(label.detail, language === 'zh' ? '星期四' : 'Thu');
  }
});

test('overlay keyboard loop includes native links and disclosure summaries', t => {
  const { workspace, element, handlers } = fixture(t);
  workspace.show('protocol');
  const first = element('first'), link = element('website'), summary = element('builtin-summary');
  element('protocol-overlay').querySelectorAll = selector => [first,
    ...(selector.includes('a[href]') ? [link] : []),
    ...(selector.includes('summary') ? [summary] : []),
  ];
  let prevented = false;
  first.focus();
  handlers.keydown({ key: 'Tab', preventDefault() { prevented = true; } });
  assert.equal(prevented, false, 'Tab must reach links and summaries before wrapping');
  summary.focus();
  handlers.keydown({ key: 'Tab', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(document.activeElement, first);
});
