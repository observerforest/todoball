import { isActive, formatWhen } from '../core.js';
import { t, getLanguage } from '../i18n/index.js';
import { scheduleDay } from '../schedule/model.js';
import { formatReminderTime } from './reminder-time.js';
import { createItemActions } from './item-actions.js';

/**
 * Render a task row with right-side actions and independently editable dates.
 * @param {{item:object, completing?:boolean, onAction:Function}} options Task and shared action dispatcher.
 * @returns {HTMLElement} One list row; the caller owns reminder picker placement.
 */
export function createTodoRow({ item, completing = false, onAction }) {
  const row = document.createElement('div'); row.className = `item ${item.status}${completing ? ' is-completing' : ''}`;
  const check = document.createElement('button'); check.type = 'button'; check.className = 'check';
  check.title = t(isActive(item) ? 'done' : 'restoreTodo'); check.setAttribute('aria-label', `${check.title}: ${item.text}`);
  check.onclick = () => onAction(item.id, isActive(item) ? 'done' : 'todo');
  const text = document.createElement('div'); text.className = 'text'; text.textContent = item.text;
  if (item.schedule && ['todo', 'done'].includes(item.status)) {
    const planned = document.createElement('button'); planned.type = 'button'; planned.className = 'when schedule-when';
    const ending = scheduleDay(item.schedule.start) === scheduleDay(item.schedule.end)
      ? formatReminderTime(item.schedule.end).slice(11) : formatWhen(item.schedule.end, Date.now(), getLanguage());
    planned.textContent = '▦ ' + formatWhen(item.schedule.start, Date.now(), getLanguage()) + ' → ' + ending;
    planned.title = t('scheduleEdit'); planned.setAttribute('aria-label', t('scheduleEdit') + ': ' + item.text);
    planned.onclick = () => onAction(item.id, 'schedule'); text.append(planned);
  }
  if (item.remindAt && isActive(item)) {
    const when = document.createElement('button'); when.type = 'button'; when.className = 'when' + (item.remindAt <= Date.now() ? ' due' : '');
    when.textContent = '⏰ ' + formatWhen(item.remindAt, Date.now(), getLanguage());
    when.title = t('editReminder'); when.setAttribute('aria-label', t('editReminder') + ': ' + formatWhen(item.remindAt, Date.now(), getLanguage()));
    when.onclick = () => onAction(item.id, 'editReminder'); text.append(when);
  }
  row.append(check, text, createItemActions(item, onAction)); return row;
}
