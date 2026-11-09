import { t } from '../i18n/index.js';
import { NO_TAG } from '../core.js';
import { tagColor } from '../todo/tag-color.js';
import { createItemAction } from '../todo/action-button.js';
import { scheduleTimeLabel } from './model.js';
import { taskTimer } from './timer-link.js';

/**
 * Build an editable time block whose sibling action buttons never nest inside a button.
 * @param {{item:object,onEdit:Function,onAction:Function,onTimer:Function,viewport?:HTMLElement}} options Shared task operations and optional action-bar clipping boundary.
 * @returns {{element:HTMLElement, edit:HTMLButtonElement, updateTimer:Function}} Block surface and in-place timer tick updater.
 */
export function createScheduleBlock({ item, onEdit, onAction, onTimer, viewport }) {
  const element = document.createElement('div'); element.dataset.eventId = item.id;
  element.className = `schedule-block schedule-color-${item.schedule.color}${item.status === 'done' ? ' is-done' : ''}`;
  const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'schedule-block-edit'; edit.dataset.eventId = item.id;
  edit.setAttribute('aria-label', `${item.text} · ${scheduleTimeLabel(item.schedule)} · ${t(item.status)} · ${t('scheduleClickEdit')}`);
  edit.onclick = () => onEdit(item.id);
  const title = document.createElement('span'); title.className = 'schedule-block-title'; title.textContent = item.text;
  const elapsed = document.createElement('span'); elapsed.className = 'schedule-block-elapsed'; elapsed.hidden = true;
  const time = document.createElement('span'); time.className = 'schedule-block-time'; time.textContent = scheduleTimeLabel(item.schedule);
  const tag = document.createElement('span'); tag.className = `schedule-block-tag tag-label tag-${tagColor(item.tag)}`;
  tag.textContent = item.tag === NO_TAG ? '' : `#${item.tag}`;
  const done = document.createElement('span'); done.className = 'schedule-block-complete'; done.textContent = `✓ ${t('scheduleComplete')}`; done.hidden = item.status !== 'done';
  const headline = document.createElement('span'); headline.className = 'schedule-block-headline'; headline.append(title, elapsed);
  const details = document.createElement('span'); details.className = 'schedule-block-details'; details.append(time, tag);
  edit.append(headline, details, done);
  const actions = document.createElement('div'); actions.className = 'schedule-block-actions';
  let current = null, toggle;
  function timerButton(clock) {
    return createItemAction({ action: clock?.status === 'running' ? 'pause' : 'play', label: t(clock?.status === 'running' ? 'pause' : clock ? 'resume' : 'startFocus'),
      onClick: () => onTimer(item.id, current?.kind) });
  }
  if (item.status === 'todo') {
    toggle = timerButton(null); actions.append(toggle);
    actions.append(createItemAction({ action: item.remindAt ? 'clearReminder' : 'remind', label: t(item.remindAt ? 'clearReminder' : 'remind'), onClick: () => onAction(item.id, item.remindAt ? 'clearReminder' : 'remind') }));
  }
  actions.append(createItemAction({ action: 'removeSchedule', label: t('scheduleRemove'), onClick: () => onAction(item.id, 'removeSchedule') }));
  if (item.status === 'todo') actions.append(createItemAction({ action: 'done', label: t('completeTask'), onClick: () => onAction(item.id, 'done') }));
  actions.append(createItemAction({ action: 'delete', label: t('delete'), onClick: () => onAction(item.id, 'delete') }));
  element.append(edit, actions);
  function positionActions() {
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect(), rect = element.getBoundingClientRect();
    const left = Math.max(bounds.left + 42, Math.min(rect.right - actions.offsetWidth, bounds.right - actions.offsetWidth - 4));
    actions.style.left = `${left - rect.left}px`;
  }
  element.addEventListener('pointerenter', positionActions); element.addEventListener('focusin', positionActions);
  return { element, edit, positionActions, timerKind: () => current?.kind, updateTimer(state) {
    const next = taskTimer(state, item.id);
    element.classList.toggle('is-timing', next?.status === 'running');
    elapsed.hidden = !next; elapsed.textContent = next ? `${next.status === 'paused' ? 'Ⅱ ' : '● '}${next.label}` : '';
    if (toggle && current?.status !== next?.status) {
      const replacement = timerButton(next); toggle.replaceChildren(...replacement.children);
      toggle.title = replacement.title; toggle.setAttribute('aria-label', replacement.title);
    }
    current = next;
  } };
}
