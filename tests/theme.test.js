import test from 'node:test';
import assert from 'node:assert/strict';
import { createTheme } from '../src/theme/controller.js';

function fixture({ saved, dark = false, failSave = false } = {}) {
  const root = { dataset: {} }, writes = [], listeners = new Set();
  const media = { matches: dark, addEventListener(name, fn) { listeners.add(fn); }, removeEventListener(name, fn) { listeners.delete(fn); } };
  const theme = createTheme({ root, media, read: () => saved, save(value) { if (failSave) throw new Error('quota'); writes.push(value); } });
  return { theme, root, writes, listeners, system(next) { media.matches = next; listeners.forEach(fn => fn()); } };
}

test('missing or invalid preferences follow system changes without persisting an automatic choice', () => {
  for (const saved of [undefined, null, 'unknown']) {
    const state = fixture({ saved, dark: true });
    assert.equal(state.theme.snapshot().mode, 'system');
    assert.equal(state.root.dataset.theme, 'dark');
    state.system(false);
    assert.equal(state.root.dataset.theme, 'light');
    assert.deepEqual(state.writes, []);
  }
});

test('explicit light and dark override the OS, then system resumes the current OS preference', () => {
  const state = fixture({ dark: true });
  state.theme.setMode('light');
  state.system(false); state.system(true);
  assert.equal(state.root.dataset.theme, 'light');
  state.theme.setMode('dark');
  state.system(false);
  assert.equal(state.root.dataset.theme, 'dark');
  state.theme.setMode('system');
  assert.equal(state.root.dataset.theme, 'light');
  assert.deepEqual(state.writes, ['light', 'dark', 'system']);
});

test('saved manual modes restore immediately and invalid input leaves the current choice intact', () => {
  for (const saved of ['light', 'dark']) {
    const state = fixture({ saved, dark: saved !== 'dark' });
    assert.equal(state.root.dataset.theme, saved);
    assert.equal(state.theme.setMode('invalid'), false);
    assert.equal(state.theme.snapshot().mode, saved);
    assert.deepEqual(state.writes, []);
  }
});

test('storage failures keep the current session usable and report that the choice was not saved', () => {
  const state = fixture({ failSave: true });
  assert.equal(state.theme.setMode('dark'), true);
  assert.equal(state.root.dataset.theme, 'dark');
  assert.equal(state.theme.snapshot().message, 'themeSaveError');
});

test('subscribers track the effective theme and disposal removes the OS listener', () => {
  const state = fixture(), events = [];
  const unsubscribe = state.theme.subscribe(value => events.push(value.resolved));
  state.system(true);
  assert.deepEqual(events, ['light', 'dark']);
  unsubscribe(); state.system(false);
  assert.equal(events.length, 2);
  state.theme.dispose();
  assert.equal(state.listeners.size, 0);
});
