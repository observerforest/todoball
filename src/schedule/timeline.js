import { t } from '../i18n/index.js';
import { layoutDayEvents } from './layout.js';
import { dayRange } from './model.js';
import { createScheduleBlock } from './block.js';
import { createTimelineDrop } from './drop-target.js';
import { createScheduleTooltip } from './tooltip.js';

const HOUR_HEIGHT = 56, AXIS_WIDTH = 42, INSET = 12;

/**
 * Render proportional daily blocks, shrinking overlapping columns only down to 72px.
 * @param {{host: HTMLElement, viewport: HTMLElement, onEdit: Function, onSummary: Function, onAction: Function, onTimer: Function, onDrop: Function, onVisibility?: Function, onDrag?: Function}} options Surface, scrolling area and user callbacks.
 * @returns {object} Data/language refresh and scrolling controls.
 */
export function createScheduleTimeline({ host, viewport, onEdit, onSummary, onAction, onTimer, onDrop, onVisibility = () => {}, onDrag = () => {} }) {
  const grid = document.createElement('div'); grid.className = 'schedule-grid';
  const axis = document.createElement('div'); axis.className = 'schedule-axis'; axis.setAttribute('aria-hidden', 'true');
  const lanes = document.createElement('div'); lanes.className = 'schedule-lanes';
  grid.append(axis, lanes); viewport.append(grid);
  const hint = createScheduleTooltip(host);
  let timerState = null, blocks = [];
  const drop = createTimelineDrop({ viewport, lanes, day: () => day, onDrop, hourHeight: HOUR_HEIGHT, inset: INSET, onDrag });
  let items = [], day = '', signature = '', width = 0, pendingScroll = false, currentLine = null, layout = null;
  function nowLine() {
    if (!currentLine) return;
    const range = dayRange(day), now = Date.now();
    currentLine.hidden = now < range.start || now >= range.end;
    currentLine.style.top = `${INSET + (now - range.start) / 3600000 * HOUR_HEIGHT}px`;
  }
  function scrollToInitial() {
    if (!pendingScroll || !viewport.clientHeight) return;
    const range = dayRange(day);
    const first = layout?.events[0];
    const now = Date.now(), today = now >= range.start && now < range.end;
    const initial = Math.min(first ? Math.max(first.start, range.start) : Infinity, today ? now : Infinity);
    const hour = Number.isFinite(initial) ? Math.max(0, (initial - range.start) / 3600000 - 1) : 8;
    viewport.scrollTop = hour * HOUR_HEIGHT; viewport.scrollLeft = 0; pendingScroll = false;
  }
  function scrollToTime(timestamp) {
    const range = dayRange(day);
    if (range && timestamp >= range.start && timestamp < range.end) viewport.scrollTop = Math.max(0, (timestamp - range.start) / 3600000 * HOUR_HEIGHT - 60);
  }
  function render() {
    if (!day || !viewport.clientWidth) return;
    const availableWidth = Math.max(72, viewport.clientWidth - AXIS_WIDTH - 8);
    width = viewport.clientWidth;
    const range = dayRange(day), height = (range.end - range.start) / 3600000 * HOUR_HEIGHT;
    const active = viewport.contains(document.activeElement) ? document.activeElement.dataset.eventId : null;
    hint.hide(); axis.replaceChildren(); lanes.replaceChildren(); blocks = [];
    layout = layoutDayEvents(items.map(item => ({ id: item.id, ...item.schedule })), { ...range, availableWidth });
    lanes.style.width = `${layout.width}px`;
    grid.style.height = `${height + INSET * 2}px`;
    const ticks = [];
    for (let timestamp = range.start; timestamp < range.end; timestamp += 3600000) ticks.push(timestamp);
    ticks.push(range.end);
    for (const timestamp of ticks) {
      const top = INSET + (timestamp - range.start) / 3600000 * HOUR_HEIGHT;
      const label = document.createElement('span'); label.className = 'schedule-hour'; label.style.top = `${top}px`;
      const local = new Date(timestamp);
      label.textContent = timestamp === range.end ? '24:00' : `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
      const line = document.createElement('div'); line.className = 'schedule-hour-line'; line.style.top = `${top}px`; line.setAttribute('aria-hidden', 'true');
      axis.append(label); lanes.append(line);
    }
    const byId = new Map(items.map(item => [item.id, item]));
    for (const box of layout.events) {
      const item = byId.get(box.id);
      const block = createScheduleBlock({ item, onEdit: id => { hint.hide(); onEdit(id); }, onAction, onTimer, viewport });
      const element = block.element;
      element.style.left = `${box.left}px`; element.style.width = `${box.width}px`;
      element.style.top = `${INSET + box.top * height}px`; element.style.height = `${Math.max(2, box.height * height)}px`;
      element.classList.toggle('is-short', box.height * height < 30);
      hint.bind(block.edit, item); lanes.append(element); blocks.push(block); block.updateTimer(timerState); block.positionActions();
      if (active === item.id) block.edit.focus({ preventScroll: true });
    }

    currentLine = document.createElement('div'); currentLine.className = 'schedule-now'; currentLine.setAttribute('aria-hidden', 'true'); lanes.append(currentLine); nowLine();
    onSummary(layout.events.length, Math.max(0, ...layout.events.map(event => event.columns)), layout.width > availableWidth + 1);
    scrollToInitial(); onVisibility();
  }
  new ResizeObserver(() => {
    if (!viewport.clientWidth) { width = 0; return; }
    if (viewport.clientWidth && viewport.clientWidth !== width) render();
    else scrollToInitial();
  }).observe(viewport);
  viewport.addEventListener('scroll', () => {
    const button = document.activeElement;
    const item = viewport.contains(button) && items.find(item => item.id === button.dataset.eventId);
    if (item) hint.show(button, item); else hint.hide();
    for (const block of blocks) block.positionActions();
    onVisibility();
  }, { passive: true });
  return {
    update(nextItems, nextDay, force = false) {
      const next = JSON.stringify([nextDay, nextItems.map(item => [item.id, item.text, item.tag, item.status, item.schedule, item.remindAt])]);
      if (day !== nextDay) pendingScroll = true;
      items = nextItems; day = nextDay;
      if (force || signature !== next) { signature = next; render(); }
      else { nowLine(); scrollToInitial(); }
    },
    scrollToTime,
    updateTimers(state) { timerState = state; for (const block of blocks) block.updateTimer(state); },
    visibleTimerKinds() {
      const bounds = viewport.getBoundingClientRect();
      return new Set(blocks.filter(block => {
        const rect = block.element.getBoundingClientRect();
        return bounds.height > 0 && !block.element.className.includes('is-short') && rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left + AXIS_WIDTH && rect.left < bounds.right;
      }).map(block => block.timerKind()).filter(Boolean));
    },
    bindDrag: drop.bind, cancelDrag: drop.cancel,
    scrollToNow() { scrollToTime(Date.now()); },
    hideTooltip: hint.hide,
  };
}
