import { t, translatePage } from '../i18n/index.js';
import { createChipActions, createTaskChip } from '../todo/chip.js';
import { dayTasks } from './day-tasks.js';

/**
 * Own today's overdue strip and the bounded unscheduled tray.
 * @param {{overdue:HTMLElement, tray:HTMLElement, actionHost:HTMLElement, onAction:Function, onPlanAll:Function, bindDrag:Function, cancelDrag:Function}} options Surfaces and shared task operations.
 * @returns {{update:Function, hideActions:Function}} Data refresh preserves DOM while only timer seconds change.
 */
export function createTaskTrays({ overdue, tray, actionHost, onAction, onPlanAll, bindDrag, cancelDrag }) {
  overdue.innerHTML = '<div class="tray-heading"><strong data-i18n="overdueTasks"></strong><button type="button" data-plan-all data-i18n="scheduleAllToday"></button></div><div class="task-chips"></div><p class="plan-feedback" role="status" hidden></p>';
  tray.innerHTML = '<div class="tray-heading"><strong data-i18n="unscheduledTasks"></strong><span data-i18n="dragToPlan"></span></div><div class="task-chips"></div><p class="tray-empty" data-i18n="noUnscheduled"></p>';
  const actions = createChipActions({ host: actionHost, onAction });
  let signature = '';
  overdue.querySelector('[data-plan-all]').onclick = async event => {
    const button = event.currentTarget, feedback = overdue.querySelector('.plan-feedback'); button.disabled = true;
    try {
      const count = await onPlanAll();
      feedback.textContent = t(count ? 'plannedToday' : 'noSlotsToday', { count }); feedback.hidden = false;
    } catch { feedback.textContent = t('scheduleSaveFailed'); feedback.hidden = false; }
    finally { button.disabled = false; }
  };
  return { hideActions: actions.hide, update(items, day, completing = new Set()) {
    const buckets = dayTasks(items, day);
    const next = JSON.stringify([buckets, [...completing], t('overdueTasks')]);
    if (signature === next) return; signature = next;
    cancelDrag(); actions.hide(); translatePage(overdue); translatePage(tray); overdue.hidden = !buckets.overdue.length;
    tray.querySelector('.tray-empty').hidden = !!buckets.unscheduled.length;
    for (const [host, tasks] of [[overdue, buckets.overdue], [tray, buckets.unscheduled]]) {
      const chips = host.querySelector('.task-chips'); chips.replaceChildren();
      for (const item of tasks) chips.append(createTaskChip({ item, completing: completing.has(item.id), onAction, actions, bindDrag }));
    }
  } };
}
