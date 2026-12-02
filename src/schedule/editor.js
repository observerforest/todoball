import { t, translatePage } from '../i18n/index.js';
import { createTaskSelect } from '../timer/task-select.js';
import { parseScheduleDraft, scheduleDraft, SCHEDULE_COLORS } from './model.js';

/**
 * Build one reusable schedule form so drafts survive tab, language and data refreshes.
 * @param {{root: HTMLElement, onSave: (id: string|null, value: object) => boolean, onRemove: (id: string) => void, onClose: () => void}} options Shared-item mutation callbacks; false rejects a stale save.
 * @returns {{open: (item: object|null, items: Array<object>, day: string) => void, close: () => void, refresh: () => void, isOpen: () => boolean, draftText: () => string, refreshSources: Function}} Editor lifecycle.
 */
export function createScheduleEditor({ root, onSave, onRemove, onClose }) {
  root.innerHTML = `
    <form class="schedule-form" novalidate autocomplete="off">
      <div class="schedule-editor-heading"><strong data-i18n="scheduleEdit"></strong><button type="button" class="icon" data-close data-i18n-label="scheduleClose">×</button></div>
      <label class="schedule-source"><span data-i18n="scheduleChoose"></span><select id="schedule-source" data-i18n-label="scheduleChoose"></select></label>
      <label><span data-i18n="scheduleTitle"></span><input name="text" required data-i18n-label="scheduleTitle" data-i18n-placeholder="scheduleTitlePlaceholder" /></label>
      <div class="schedule-datetime-row"><span data-i18n="scheduleStart"></span><div class="schedule-datetime" role="group" data-i18n-label="scheduleStart"><input type="date" name="startDate" data-i18n-label="scheduleStartDate" required /><input name="startTime" class="schedule-time" placeholder="09:00" maxlength="5" data-i18n-label="scheduleStartTime" required /></div></div>
      <div class="schedule-datetime-row"><span data-i18n="scheduleEnd"></span><div class="schedule-datetime" role="group" data-i18n-label="scheduleEnd"><input type="date" name="endDate" data-i18n-label="scheduleEndDate" required /><input name="endTime" class="schedule-time" placeholder="10:00" maxlength="5" data-i18n-label="scheduleEndTime" required /></div></div>
      <div class="schedule-color-row"><span data-i18n="scheduleColor"></span><div class="schedule-colors" role="group" data-i18n-label="scheduleColor"></div></div>
      <p class="schedule-editor-note" data-i18n="scheduleReminderNote"></p>
      <p class="schedule-error" role="alert" hidden></p>
      <div class="schedule-form-actions"><button type="button" data-remove data-i18n="scheduleRemove"></button><button type="submit" class="schedule-primary" data-i18n="scheduleSave"></button></div>
    </form>`;
  const form = root.querySelector('form'), fields = form.elements;
  const source = root.querySelector('select'), sourceRow = root.querySelector('.schedule-source');
  const error = root.querySelector('.schedule-error'), remove = root.querySelector('[data-remove]');
  const choose = createTaskSelect(source);
  let id = null, day = '', items = [], color = 'blue', errorKey = '';
  const labels = { text: 'scheduleTitle', startDate: 'scheduleStartDate', startTime: 'scheduleStartTime', endDate: 'scheduleEndDate', endTime: 'scheduleEndTime' };
  let initial = {};
  function values() { return Object.fromEntries(Object.keys(labels).map(name => [name, fields[name].value])); }
  function draftText() {
    if (root.hidden) return '';
    const changed = Object.entries(values()).filter(([name, value]) => initial[name] !== value)
      .map(([name, value]) => `${t(labels[name])} ${value}`);
    if (initial.color !== color) changed.push(t(`scheduleColor_${color}`));
    return changed.join('\n');
  }
  function refreshSources(available) {
    items = available.filter(item => !item.deleted && item.status === 'todo');
    source.replaceChildren(new Option(t('scheduleNewTask'), ''), ...items.map(item => new Option(item.text, item.id)));
    source.value = id || ''; sourceRow.hidden = !!id; choose.refresh();
  }
  const colors = SCHEDULE_COLORS.map(value => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = `schedule-swatch schedule-color-${value}`;
    button.addEventListener('click', () => { color = value; refreshColors(); });
    root.querySelector('.schedule-colors').append(button);
    return { value, button };
  });
  function refreshColors() {
    for (const entry of colors) {
      entry.button.setAttribute('aria-label', t(`scheduleColor_${entry.value}`));
      entry.button.title = t(`scheduleColor_${entry.value}`);
      entry.button.setAttribute('aria-pressed', String(color === entry.value));
    }
  }
  function fill(item) {
    const draft = scheduleDraft(item, day);
    const [startDate, startTime] = draft.start.split('T'), [endDate, endTime] = draft.end.split('T');
    for (const [name, value] of Object.entries({ text: draft.text, startDate, startTime, endDate, endTime })) fields[name].value = value;
    color = draft.color; initial = { ...values(), color }; refreshColors(); remove.hidden = !item?.schedule;
    error.hidden = true; errorKey = '';
  }
  function refresh() {
    translatePage(root); refreshColors();
    if (source.options[0]) source.options[0].textContent = t('scheduleNewTask');
    choose.refresh();
    if (errorKey) error.textContent = t(errorKey);
  }
  source.addEventListener('change', () => { id = source.value || null; fill(items.find(item => item.id === id)); });
  root.querySelector('[data-close]').addEventListener('click', onClose);
  remove.addEventListener('click', () => { if (id) onRemove(id); });
  form.addEventListener('input', () => { error.hidden = true; errorKey = ''; });
  form.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
    try { if (form.querySelector('input:open')) return; } catch {}
    event.preventDefault(); form.requestSubmit();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = parseScheduleDraft({ text: fields.text.value,
      start: `${fields.startDate.value}T${fields.startTime.value.trim()}`,
      end: `${fields.endDate.value}T${fields.endTime.value.trim()}`, color });
    errorKey = !value ? 'scheduleInvalid' : onSave(id, value) === false ? 'scheduleMissing' : '';
    if (errorKey) { error.textContent = t(errorKey); error.hidden = false; }
  });
  root.hidden = true;
  return {
    open(item, available, selectedDay) {
      id = item?.id || null; day = selectedDay;
      refreshSources(available);
      fill(item); root.hidden = false; refresh(); fields.text.focus();
    },
    close() { root.hidden = true; }, refresh, draftText, refreshSources, isOpen: () => !root.hidden,
  };
}
