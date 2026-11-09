import { STATUSES } from '../core.js';
import { t } from '../i18n/index.js';
import { createPopupMenu } from '../navigation/menu.js';

/**
 * Display one compact status selector in the All view's navigation row.
 * @param {{root: HTMLElement, onSelect: (status:string) => void}} options Empty host and selection callback.
 * @returns {{update: (items:object[], status:string) => void, close: Function}} Updates counts without replacing focused controls.
 */
export function createStatusMenu({ root, onSelect }) {
  const trigger = document.createElement('button');
  trigger.type = 'button'; trigger.className = 'status-trigger';
  trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-expanded', 'false');
  trigger.innerHTML = '<span class="status-label"></span><svg class="status-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4" /></svg>';
  const label = trigger.querySelector('.status-label');
  const popup = document.createElement('div');
  popup.className = 'popup-menu status-menu'; popup.hidden = true; popup.setAttribute('role', 'menu');
  const buttons = STATUSES.map(status => {
    const button = document.createElement('button'); button.type = 'button';
    button.setAttribute('role', 'menuitemradio');
    button.onclick = () => { onSelect(status); trigger.focus(); };
    popup.append(button); return button;
  });
  root.append(trigger, popup);
  const menu = createPopupMenu({ trigger, popup });
  return {
    close: menu.close,
    update(items, status) {
      label.textContent = `${t(status)} ${items.filter(item => item.status === status).length}`;
      buttons.forEach((button, index) => {
        const value = STATUSES[index]; button.textContent = `${t(value)} ${items.filter(item => item.status === value).length}`;
        button.setAttribute('aria-checked', String(value === status));
      });
    },
  };
}
