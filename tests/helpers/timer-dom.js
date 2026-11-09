import { parseFragment } from 'parse5';

class Element {
  constructor(tagName = 'div') {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.handlers = {};
    this.hidden = false;
    this.disabled = false;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = { toggle: (name, enabled) => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (enabled) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
    } };
  }
  get className() { return this.attributes.class || ''; }
  set className(value) { this.attributes.class = value; }
  get id() { return this.attributes.id || ''; }
  set id(value) { this.attributes.id = value; }
  get textContent() { return (this._text || '') + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
  get value() { return this._value ?? (this.tagName === 'select' ? this.options[0]?.value || '' : this.attributes.value || ''); }
  set value(value) { this._value = String(value); }
  get options() { return this.children.filter(child => child.tagName === 'option'); }
  set innerHTML(markup) {
    const convert = node => {
      const element = new Element(node.tagName || 'text');
      for (const { name, value } of node.attrs || []) element.setAttribute(name, value);
      element._text = node.value || '';
      element.append(...(node.childNodes || []).map(convert));
      return element;
    };
    this.replaceChildren(...parseFragment(markup).childNodes.map(convert));
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value);
    if (name === 'hidden') this.hidden = true;
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  append(...children) {
    for (const child of children) {
      if (child.parentElement) child.parentElement.children = child.parentElement.children.filter(item => item !== child);
      child.parentElement = this;
      this.children.push(child);
    }
  }
  before(element) {
    const parent = this.parentElement;
    parent.children.splice(parent.children.indexOf(this), 0, element);
    element.parentElement = parent;
  }
  replaceChildren(...children) { this.children = []; this._text = ''; this.append(...children); }
  add(option) { this.append(option); }
  addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
  dispatchEvent(event) { for (const handler of this.handlers[event.type] || []) handler(event); }
  click() { if (!this.disabled) this.dispatchEvent({ type: 'click' }); }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  contains(target) { return target === this || this.children.some(child => child.contains(target)); }
  matches(selector) {
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector.startsWith('.')) return this.className.split(' ').includes(selector.slice(1));
    const attribute = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attribute) return this.getAttribute(attribute[1]) !== null && (attribute[2] === undefined || this.getAttribute(attribute[1]) === attribute[2]);
    return this.tagName === selector;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
}

/**
 * Supply a minimal document and in-memory storage for timer controller tests.
 * @param {object} context Node test context; globals are restored after the test.
 * @param {object|null} persisted Optional fake saved timer state.
 * @returns {object} Timer host, deterministic time, visibility and recorded callbacks.
 */
export function timerFixture(context, persisted = null) {
  const names = ['document', 'window', 'localStorage', 'Option', 'setInterval'];
  const originals = Object.fromEntries(names.map(name => [name, globalThis[name]]));
  const overlay = new Element(); overlay.id = 'timer-overlay';
  const root = new Element(); root.id = 'timer-page'; overlay.append(root);
  let now = 1000, visible = false, interval;
  const indicators = [], changes = [], writes = [];
  const storage = new Map(persisted ? [['todoball.timers.v1', JSON.stringify(persisted)]] : []);
  globalThis.document = { addEventListener() {}, createElement: tag => new Element(tag), activeElement: null };
  globalThis.window = { addEventListener() {} };
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) { storage.set(key, value); writes.push({ key, value }); },
  };
  globalThis.Option = class extends Element {
    constructor(text, value) { super('option'); this.textContent = text; this.value = value; }
  };
  globalThis.setInterval = callback => { interval = callback; return 1; };
  context.mock.method(Date, 'now', () => now);
  context.after(() => { for (const name of names) globalThis[name] = originals[name]; });
  return {
    root, overlay, storage, writes, indicators, changes,
    controls: id => root.querySelector(`#${id}`),
    advance(value) { now = value; interval(); },
    visible(value) { visible = value; },
    options: { root, onChange: () => changes.push(now), onIndicator: value => indicators.push(value), isVisible: () => visible },
  };
}
