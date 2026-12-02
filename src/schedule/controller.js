import { t, translatePage } from '../i18n/index.js';
import { dayRange, scheduledItems, scheduleDay } from './model.js';
import { createScheduleEditor } from './editor.js';
import { createScheduleTimeline } from './timeline.js';
import { createTaskTrays } from './task-trays.js';
import { createTimerBanner } from './timer-banner.js';

/**
 * Own the daily timeline, task trays and editing over the shared todo data source.
 * @param {{root:HTMLElement, navigation:HTMLElement, actionHost:HTMLElement, onSave:Function, onRemove:Function, onAction:Function, onPlanAll:Function, onTimer:Function, onOpenTimer:Function, onToggleTimer:Function, onEndTimer:Function, onDayChange?:Function}} options Shared task/clock operations and selected-day navigation.
 * @returns {object} Selected day, task/timer refresh, editing() state and focus controls.
 */
export function createSchedule({ root, navigation, actionHost, onSave, onRemove, onAction, onPlanAll, onTimer,
  onOpenTimer, onToggleTimer, onEndTimer, onDayChange = () => {} }) {
  navigation.innerHTML = '<button type="button" data-prev data-i18n-label="schedulePrevious">‹</button><button type="button" data-today data-i18n="scheduleToday"></button><button type="button" data-next data-i18n-label="scheduleNext">›</button>';
  root.innerHTML = `
    <div class="schedule-overview">
      <div class="plan-timers" hidden></div>
      <section class="today-overdue" hidden></section>
      <div class="schedule-viewport" tabindex="0" role="region" data-i18n-label="scheduleTimeline"></div>
      <p class="schedule-scroll-hint" data-i18n="scheduleScrollHint" hidden></p>
      <section class="unscheduled-tray"></section>
    </div>
    <div class="schedule-editor" hidden></div>`;
  const overview = root.querySelector('.schedule-overview'), viewport = root.querySelector('.schedule-viewport');
  let items = [], day = scheduleDay(), timerState = null, completing = new Set();
  function close() { editor.close(); overview.hidden = false; render(true); viewport.focus({ preventScroll: true }); }
  const editor = createScheduleEditor({
    root: root.querySelector('.schedule-editor'), onClose: close,
    onSave(id, value) {
      if (onSave(id, value) === false) return false;
      day = scheduleDay(value.schedule.start); close(); timeline.scrollToTime(value.schedule.start); return true;
    },
    onRemove(id) { onRemove(id); close(); },
  });
  const banner = createTimerBanner({ root: root.querySelector('.plan-timers'), onOpen: onOpenTimer, onToggle: onToggleTimer, onEnd: onEndTimer });
  function refreshBanner() { banner.update(timerState, timeline.visibleTimerKinds()); }
  const timeline = createScheduleTimeline({ host: root, viewport, onEdit: id => edit(id), onAction, onTimer,
    onDrop(id, schedule) {
      const item = items.find(item => item.id === id);
      if (!item || item.deleted || item.status !== 'todo' || item.schedule) return;
      onSave(id, { schedule });
    },
    onVisibility: () => queueMicrotask(refreshBanner), onDrag: () => trays.hideActions(),
    onSummary(count, columns, overflow) { root.querySelector('.schedule-scroll-hint').hidden = !overflow; },
  });
  const trays = createTaskTrays({ overdue: root.querySelector('.today-overdue'), tray: root.querySelector('.unscheduled-tray'),
    actionHost, onAction, onPlanAll, bindDrag: timeline.bindDrag, cancelDrag: timeline.cancelDrag });
  function render(force = false) {
    timeline.update(scheduledItems(items), day, force); trays.update(items, day, completing); refreshBanner(); onDayChange(day);
  }
  function edit(id = null) {
    const item = items.find(item => item.id === id && !item.deleted);
    if (id && !item) return;
    timeline.cancelDrag(); timeline.hideTooltip(); trays.hideActions(); overview.hidden = true;
    editor.open(item || null, items, day);
  }
  function moveDay(delta) {
    const date = new Date(dayRange(day).start); date.setDate(date.getDate() + delta);
    day = scheduleDay(date.getTime()); timeline.cancelDrag(); render();
  }
  navigation.querySelector('[data-prev]').addEventListener('click', () => moveDay(-1));
  navigation.querySelector('[data-next]').addEventListener('click', () => moveDay(1));
  navigation.querySelector('[data-today]').addEventListener('click', () => { day = scheduleDay(); render(); timeline.scrollToNow(); });
  translatePage(root); translatePage(navigation);
  return {
    editing: editor.isOpen, draftText: editor.draftText,
    refreshDraftSources(available) { if (editor.isOpen()) editor.refreshSources(available); },
    selectedDay: () => day,
    focus() { if (!root.contains(document.activeElement)) viewport.focus({ preventScroll: true }); },
    updateItems(next, fading = new Set()) { items = next; completing = fading; render(); }, edit,
    updateTimers(state) { timerState = state; timeline.updateTimers(state); refreshBanner(); },
    resetEditor() {
      editor.close(); overview.hidden = false;
      timeline.cancelDrag(); timeline.hideTooltip(); trays.hideActions();
    },
    hideTransient() { trays.hideActions(); timeline.hideTooltip(); timeline.cancelDrag(); },
    refreshLanguage() { translatePage(root); translatePage(navigation); editor.refresh(); render(true); },
    dismiss() { if (!editor.isOpen() || root.hidden) return false; close(); return true; },
  };
}
