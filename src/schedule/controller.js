import { t, translatePage } from '../i18n/index.js';
import { dayRange, scheduledItems, scheduleDay } from './model.js';
import { createScheduleEditor } from './editor.js';
import { createScheduleTimeline } from './timeline.js';

/**
 * Own selected-day navigation and editing over the shared todo data source.
 * @param {{root: HTMLElement, onSave: (id: string|null, value: object) => boolean, onRemove: (id: string) => void, onDayChange?: (day: string) => void}} options Persistence and selected-day headings are delegated to the main workspace.
 * @returns {{selectedDay: () => string, focus: () => void, updateItems: (items: Array<object>) => void, edit: (id: string) => void, refreshLanguage: () => void, dismiss: () => boolean}} Workspace integration and list-to-schedule editing.
 */
export function createSchedule({ root, onSave, onRemove, onDayChange = () => {} }) {
  root.innerHTML = `
    <div class="schedule-overview">
      <div class="schedule-toolbar">
        <button type="button" class="icon" data-prev data-i18n-label="schedulePrevious"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m15 6-6 6 6 6" /></svg></button>
        <input type="date" class="schedule-day" data-i18n-label="scheduleDate" />
        <button type="button" class="icon" data-next data-i18n-label="scheduleNext"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6" /></svg></button>
        <button type="button" class="schedule-today" data-i18n="scheduleToday"></button>
        <button type="button" class="schedule-add schedule-primary" data-i18n="scheduleAdd"></button>
      </div>
      <div class="schedule-summary" aria-live="polite"></div>
      <p class="schedule-empty" data-i18n="scheduleEmpty"></p>
      <div class="schedule-viewport" tabindex="0" role="region" data-i18n-label="scheduleTimeline"></div>
      <p class="schedule-scroll-hint" data-i18n="scheduleScrollHint" hidden></p>
    </div>
    <div class="schedule-editor" hidden></div>`;
  const overview = root.querySelector('.schedule-overview'), dayInput = root.querySelector('.schedule-day');
  const add = root.querySelector('.schedule-add'), summary = root.querySelector('.schedule-summary');
  let items = [], day = scheduleDay();
  dayInput.value = day;
  function close() { editor.close(); overview.hidden = false; render(true); add.focus({ preventScroll: true }); }
  const editor = createScheduleEditor({
    root: root.querySelector('.schedule-editor'), onClose: close,
    onSave(id, value) {
      if (onSave(id, value) === false) return false;
      day = scheduleDay(value.schedule.start); dayInput.value = day; close();
      timeline.scrollToTime(value.schedule.start); return true;
    },
    onRemove(id) { onRemove(id); close(); },
  });
  const timeline = createScheduleTimeline({
    host: root, viewport: root.querySelector('.schedule-viewport'),
    onEdit: id => edit(id),
    onSummary(count, columns, overflow) {
      summary.textContent = t('scheduleCount', { count }) + (columns > 1 ? ` · ${t('scheduleParallel', { count: columns })}` : '');
      root.querySelector('.schedule-empty').hidden = count > 0;
      root.querySelector('.schedule-scroll-hint').hidden = !overflow;
    },
  });
  function render(force = false) { timeline.update(scheduledItems(items), day, force); onDayChange(day); }
  function edit(id = null) {
    const item = items.find(item => item.id === id && !item.deleted);
    if (id && !item) return;
    timeline.hideTooltip(); overview.hidden = true;
    editor.open(item || null, items, day);
  }
  function moveDay(delta) {
    const date = new Date(dayRange(day).start); date.setDate(date.getDate() + delta);
    day = scheduleDay(date.getTime()); dayInput.value = day; render();
  }
  root.querySelector('[data-prev]').addEventListener('click', () => moveDay(-1));
  root.querySelector('[data-next]').addEventListener('click', () => moveDay(1));
  dayInput.addEventListener('change', () => { if (dayRange(dayInput.value)) { day = dayInput.value; render(); } else dayInput.value = day; });
  root.querySelector('.schedule-today').addEventListener('click', () => { day = scheduleDay(); dayInput.value = day; render(); timeline.scrollToNow(); });
  add.addEventListener('click', () => edit());
  translatePage(root);
  return {
    selectedDay: () => day,
    focus() { if (!root.contains(document.activeElement)) add.focus({ preventScroll: true }); },
    updateItems(next) { items = next; render(); }, edit,
    refreshLanguage() { translatePage(root); editor.refresh(); render(true); },
    dismiss() { if (!editor.isOpen() || root.hidden) return false; close(); return true; },
  };
}
