import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace } from '../src/workspace.js';

test('all five tabs support keyboard navigation, programmatic scheduling and ghost fallback', () => {
  const names = ['todo', 'schedule', 'timer', 'protocol', 'settings'];
  let focused = '';
  const shown = [];
  const elements = {};
  for (const name of names) {
    elements[`${name}-page`] = {};
    elements[`${name}-tab`] = {
      handlers: {}, attributes: {},
      addEventListener(event, handler) { this.handlers[event] = handler; },
      setAttribute(key, value) { this.attributes[key] = value; },
      focus() { focused = `${name}-tab`; },
    };
  }
  globalThis.document = { getElementById: id => elements[id] };
  const workspace = createWorkspace(Object.fromEntries(names.map(name => [name, () => { focused = name; }])), {
    onShow(name) { assert.equal(elements[`${name}-page`].hidden, false); shown.push(name); },
  });
  const key = (name, key) => elements[`${name}-tab`].handlers.keydown({ key, preventDefault() {} });
  key('todo', 'ArrowLeft');
  assert.equal(focused, 'settings-tab');
  assert.equal(elements['settings-page'].hidden, false);
  key('settings', 'ArrowRight');
  assert.equal(focused, 'todo-tab');
  key('todo', 'End');
  assert.equal(focused, 'settings-tab');
  key('settings', 'Home');
  assert.equal(focused, 'todo-tab');
  elements['settings-tab'].handlers.click();
  assert.equal(focused, 'settings');
  assert.equal(elements['settings-tab'].attributes['aria-selected'], 'true');
  assert.equal(elements['timer-page'].hidden, true);
  workspace.focus();
  assert.equal(focused, 'settings');
  assert.equal(workspace.prepareGhost(), true);
  assert.equal(elements['todo-page'].hidden, false);
  assert.equal(elements['settings-page'].hidden, true);
  elements['timer-tab'].handlers.click();
  assert.equal(workspace.prepareGhost(), false);
  assert.equal(elements['timer-page'].hidden, false);
  key('timer', 'ArrowLeft');
  assert.equal(focused, 'schedule-tab');
  key('schedule', 'ArrowRight');
  assert.equal(focused, 'timer-tab');
  assert.equal(shown.at(-1), 'timer');
  workspace.show('schedule');
  assert.equal(focused, 'schedule');
  assert.equal(elements['schedule-page'].hidden, false);
  assert.equal(workspace.prepareGhost(), false);
  assert.equal(elements['schedule-page'].hidden, false);
  workspace.show('protocol');
  assert.equal(focused, 'protocol');
  assert.equal(elements['protocol-page'].hidden, false);
  assert.equal(workspace.prepareGhost(), true);
  assert.equal(elements['todo-page'].hidden, false);
  assert.equal(elements['protocol-page'].hidden, true);
});
