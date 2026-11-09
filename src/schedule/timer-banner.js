import { t } from '../i18n/index.js';
import { clockValue, formatClock } from '../timer/model.js';
import { createItemAction } from '../todo/action-button.js';

/**
 * Keep offscreen/independent clocks reachable from the daily plan, including dual timers.
 * @param {{root:HTMLElement,onOpen:Function,onToggle:Function,onEnd:Function}} options Banner host and clock actions.
 * @returns {{update:Function}} Updates elapsed text without rebuilding buttons on every tick.
 */
export function createTimerBanner({ root, onOpen, onToggle, onEnd }) {
  const rows = new Map();
  for (const kind of ['countdown', 'stopwatch']) {
    const row = document.createElement('div'); row.className = 'plan-timer-banner'; row.hidden = true;
    const name = document.createElement('button'); name.type = 'button'; name.className = 'plan-timer-name'; name.onclick = () => onOpen(kind);
    const time = document.createElement('span'); time.className = 'plan-timer-time';
    const toggle = createItemAction({ action: 'pause', label: t('pause'), onClick: () => onToggle(kind) });
    const end = createItemAction({ action: 'stop', label: t('stopFocus'), onClick: () => onEnd(kind) });
    row.append(name, time, toggle, end); root.append(row); rows.set(kind, { row, name, time, toggle, end, status: null });
  }
  return { update(state, visibleKinds) {
    if (!state) { root.hidden = true; return; }
    for (const [kind, view] of rows) {
      const clock = state[kind];
      view.row.hidden = !['running', 'paused'].includes(clock.status) || visibleKinds.has(kind);
      if (view.row.hidden) continue;
      view.name.textContent = clock.task?.text || t(kind);
      const full = formatClock(clockValue(state, kind, Date.now()), kind === 'countdown');
      view.time.textContent = full.startsWith('00:') ? full.slice(3) : full;
      const label = t(clock.status === 'running' ? 'pause' : 'resume');
      if (view.status !== clock.status) {
        const toggle = createItemAction({ action: clock.status === 'running' ? 'pause' : 'play', label, onClick: () => onToggle(kind) });
        view.toggle.replaceChildren(...toggle.children); view.status = clock.status;
      }
      view.toggle.title = label; view.toggle.setAttribute('aria-label', label); view.end.title = t('stopFocus'); view.end.setAttribute('aria-label', t('stopFocus'));
    }
    root.hidden = [...rows.values()].every(view => view.row.hidden);
  } };
}
