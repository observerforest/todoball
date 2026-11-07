import { t } from '../i18n/index.js';
import { layoutDayEvents } from './layout.js';
import { dayRange, scheduleTimeLabel } from './model.js';
import { createScheduleTooltip } from './tooltip.js';

const HOUR_HEIGHT = 56, AXIS_WIDTH = 42, INSET = 12;

/**
 * Render proportional daily blocks, shrinking overlapping columns only down to 72px.
 * @param {{host: HTMLElement, viewport: HTMLElement, onEdit: (id: string) => void, onSummary: (count: number, columns: number, overflow: boolean) => void}} options Surface, scrolling area and user callbacks.
 * @returns {{update: (items: Array<object>, day: string, force?: boolean) => void, scrollToTime: (timestamp: number) => void, scrollToNow: () => void, hideTooltip: () => void}} Data/language refresh and scrolling controls.
 */
export function createScheduleTimeline({ host, viewport, onEdit, onSummary }) {
  const grid = document.createElement('div'); grid.className = 'schedule-grid';
  const axis = document.createElement('div'); axis.className = 'schedule-axis'; axis.setAttribute('aria-hidden', 'true');
  const lanes = document.createElement('div'); lanes.className = 'schedule-lanes';
  grid.append(axis, lanes); viewport.append(grid);
  const hint = createScheduleTooltip(host);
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
    const hour = first ? Math.max(0, (Math.max(first.start, range.start) - range.start) / 3600000 - .5) : 8;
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
    hint.hide(); axis.replaceChildren(); lanes.replaceChildren();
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
      const item = byId.get(box.id), button = document.createElement('button');
      button.type = 'button'; button.dataset.eventId = item.id;
      button.className = `schedule-block schedule-color-${item.schedule.color}${item.status === 'done' ? ' is-done' : ''}`;
      button.style.left = `${box.left}px`; button.style.width = `${box.width}px`;
      button.style.top = `${INSET + box.top * height}px`; button.style.height = `${Math.max(2, box.height * height)}px`;
      button.classList.toggle('is-short', box.height * height < 30);
      button.setAttribute('aria-label', `${item.text} · ${scheduleTimeLabel(item.schedule)} · ${t(item.status)} · ${t('scheduleClickEdit')}`);
      const time = document.createElement('span'); time.className = 'schedule-block-time'; time.textContent = scheduleTimeLabel(item.schedule);
      const title = document.createElement('span'); title.className = 'schedule-block-title'; title.textContent = item.text;
      button.append(time, title);
      button.addEventListener('click', () => { hint.hide(); onEdit(item.id); });
      hint.bind(button, item); lanes.append(button);
      if (active === item.id) button.focus({ preventScroll: true });
    }
    currentLine = document.createElement('div'); currentLine.className = 'schedule-now'; currentLine.setAttribute('aria-hidden', 'true'); lanes.append(currentLine); nowLine();
    onSummary(layout.events.length, Math.max(0, ...layout.events.map(event => event.columns)), layout.width > availableWidth + 1);
    scrollToInitial();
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
  }, { passive: true });
  return {
    update(nextItems, nextDay, force = false) {
      const next = JSON.stringify([nextDay, nextItems.map(item => [item.id, item.text, item.tag, item.status, item.schedule])]);
      if (day !== nextDay) pendingScroll = true;
      items = nextItems; day = nextDay;
      if (force || signature !== next) { signature = next; render(); }
      else { nowLine(); scrollToInitial(); }
    },
    scrollToTime,
    scrollToNow() { scrollToTime(Date.now()); },
    hideTooltip: hint.hide,
  };
}
