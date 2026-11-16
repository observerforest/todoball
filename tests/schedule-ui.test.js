import { setLanguage } from '../src/i18n/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScheduleTimeline } from '../src/schedule/timeline.js';
import { createScheduleBlock } from '../src/schedule/block.js';
import { createTimerBanner } from '../src/schedule/timer-banner.js';
import { createTimelineDrop } from '../src/schedule/drop-target.js';
import { initialTimers } from '../src/timer/model.js';
import { createChipActions } from '../src/todo/chip.js';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.attrs = {}; this.events = {}; this.className = ''; this.hidden = false;
    this.clientWidth = 300; this.clientHeight = 500; this.scrollTop = 0; this.isConnected = true; this.offsetWidth = 130;
    this.classList = { add: name => { this.className += ` ${name}`; }, remove: name => { this.className = this.className.split(' ').filter(x => x !== name).join(' '); }, toggle: (name, enabled) => enabled ? this.classList.add(name) : this.classList.remove(name) };
  }
  append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  replaceWith(next) { const p = this.parentElement; p.children[p.children.indexOf(this)] = next; next.parentElement = p; }
  setAttribute(key, value) { this.attrs[key] = value; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(name, fn) { (this.events[name] ||= []).push(fn); }
  dispatch(name, event = {}) { for (const fn of this.events[name] || []) fn(event); }
  getBoundingClientRect() { return this.bounds || { top: 0, left: 0, bottom: 500, right: 300, width: 300, height: 500 }; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...((selector.startsWith('.') ? child.className.split(' ').includes(selector.slice(1)) : child.tagName === selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  focus() { document.activeElement = this; let current = this; while (current) { current.dispatch('focusin'); current = current.parentElement; } }
  setPointerCapture(id) { this.capture = id; }
  hasPointerCapture(id) { return this.capture === id; }
  releasePointerCapture(id) { this.capture = null; this.dispatch('lostpointercapture', { pointerId: id }); }
}
function fixture(t) {
  const keys = ['document', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const originals = keys.map(key => globalThis[key]), frames = new Map(); let serial = 0;
  globalThis.document = { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag), addEventListener() {}, body: new Element(), activeElement: null };
  globalThis.window = { addEventListener() {} }; globalThis.ResizeObserver = class { observe() {} };
  globalThis.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial; }; globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => keys.forEach((key, index) => { globalThis[key] = originals[index]; })); return { frames };
}
const task = { id: 'fake', text: 'Preview task', tag: 'Work', status: 'todo', remindAt: null, schedule: { start: new Date(2026,10,10,9).getTime(), end: new Date(2026,10,10,10).getTime(), color: 'blue' } };

test('a reminder-only update replaces the timeline action and closure with the latest item', t => {
  fixture(t); const host = new Element(), viewport = new Element(), actions = [];
  const timeline = createScheduleTimeline({ host, viewport, onEdit() {}, onSummary() {}, onAction: (...args) => actions.push(args), onTimer() {}, onDrop() {} });
  timeline.update([task], '2026-11-10');
  timeline.update([{ ...task, remindAt: task.schedule.start }], '2026-11-10');
  const button = viewport.querySelectorAll('button').find(button => button.attrs['aria-label'] === '清除提醒');
  assert.ok(button); button.onclick(); assert.deepEqual(actions, [['fake', 'clearReminder']]);
});

test('compact blocks keep the title alongside the clock and time alongside tag, with no nested actions', t => {
  fixture(t); const block = createScheduleBlock({ item: task, onEdit() {}, onAction() {}, onTimer() {} });
  const title = block.edit.querySelector('.schedule-block-title'), elapsed = block.edit.querySelector('.schedule-block-elapsed');
  assert.notEqual(title.parentElement, block.edit); assert.equal(title.parentElement, elapsed.parentElement);
  assert.equal(block.edit.querySelectorAll('button').length, 0);
  const time = block.edit.querySelector('.schedule-block-time'), tag = block.edit.querySelector('.schedule-block-tag');
  assert.notEqual(time.parentElement, block.edit); assert.equal(time.parentElement, tag.parentElement);
});

test('only the clock actually represented by a visible block is hidden from the banner', t => {
  fixture(t); const root = new Element(), state = initialTimers();
  for (const kind of ['stopwatch', 'countdown']) Object.assign(state[kind], { status: 'running', task: { id: 'fake', text: 'Preview task' }, startedAt: Date.now(), deadline: Date.now() + 60000 });
  const banner = createTimerBanner({ root, onOpen() {}, onToggle() {}, onEnd() {} });
  banner.update(state, new Set(['countdown']));
  assert.equal(root.children[0].hidden, true); assert.equal(root.children[1].hidden, false);
});

test('lost pointer capture during a list refresh cancels the drag and auto-scroll frame', t => {
  const { frames } = fixture(t), viewport = new Element(), lanes = new Element(), source = new Element();
  const drop = createTimelineDrop({ viewport, lanes, day: () => '2026-11-10', onDrop() { assert.fail('cancelled drag must not schedule'); }, hourHeight: 56, inset: 12 });
  drop.bind(source, task);
  source.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 400 });
  source.dispatch('pointermove', { clientX: 100, clientY: 30 });
  assert.ok(document.body.className.includes('planning-drag')); assert.ok(frames.size);
  source.releasePointerCapture(1);
  assert.ok(!document.body.className.includes('planning-drag')); assert.equal(frames.size, 0);
});

test('lifting a chip from below the timeline does not scroll before entering its viewport', t => {
  fixture(t); const viewport = new Element(), lanes = new Element(), source = new Element();
  const drop = createTimelineDrop({ viewport, lanes, day: () => '2026-11-10', onDrop() {}, hourHeight: 56, inset: 12 });
  drop.bind(source, task);
  source.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 560 });
  source.dispatch('pointermove', { clientX: 100, clientY: 540 });
  assert.equal(viewport.scrollTop, 0); drop.cancel();
});

test('Escape dismisses chip actions without reopening when focus returns to its title', t => {
  fixture(t); const host = new Element(), chip = new Element(), title = new Element('button'); title.className = 'chip-title'; chip.append(title); host.append(chip);
  const actions = createChipActions({ host, onAction() {} }); actions.bind(chip, task);
  title.focus(); const layer = host.querySelector('.chip-actions-layer'); assert.equal(layer.hidden, false);
  layer.querySelector('button').focus();
  layer.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(layer.hidden, true); assert.equal(document.activeElement, title);
});

// These assertions verify Chinese labels independently of the host system locale.
test.beforeEach(() => setLanguage('zh'));
