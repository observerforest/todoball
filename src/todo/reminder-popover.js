import { t } from '../i18n/index.js';

/**
 * Show the existing reminder picker without navigating away from the daily plan.
 * @param {{host:HTMLElement, onClose:Function}} options Base workspace and draft dismissal.
 * @returns {{update:Function}} Opens a picker for a task, retaining focused fields across unrelated renders.
 */
export function createReminderPopover({ host, onClose }) {
  const root = document.createElement('section'); root.className = 'reminder-popover'; root.hidden = true;
  root.setAttribute('role', 'region');
  const heading = document.createElement('div'); heading.className = 'reminder-popover-heading';
  const title = document.createElement('strong'), close = document.createElement('button'); close.type = 'button'; close.textContent = '×'; close.onclick = onClose;
  const body = document.createElement('div'); heading.append(title, close); root.append(heading, body); host.append(root);
  let current = null;
  return { update(item, makePicker) {
    root.hidden = !item;
    if (!item) { current = null; body.replaceChildren(); return; }
    title.textContent = item.text; close.setAttribute('aria-label', t('dismiss')); root.setAttribute('aria-label', t('editReminder'));
    if (current !== item.id) { current = item.id; body.replaceChildren(makePicker(item)); }
  } };
}
