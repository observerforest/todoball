import { t } from '../i18n/index.js';
import { scheduleTimeLabel } from './model.js';

/**
 * Keep full block details inside the small native window, available to pointer and keyboard users.
 * @param {HTMLElement} host Schedule page, used as the popup positioning boundary.
 * @returns {{bind: (button: HTMLButtonElement, item: object) => void, show: (button: HTMLButtonElement, item: object) => void, hide: () => void}} Block bindings and scroll/dismiss cleanup.
 */
export function createScheduleTooltip(host) {
  const popup = document.createElement('div');
  popup.id = 'schedule-tooltip'; popup.className = 'schedule-tooltip'; popup.hidden = true; popup.setAttribute('role', 'tooltip');
  const title = document.createElement('strong'), time = document.createElement('p'), detail = document.createElement('p');
  popup.append(title, time, detail); host.append(popup);
  let source = null, timeout;
  function hide() { clearTimeout(timeout); popup.hidden = true; source?.removeAttribute('aria-describedby'); source = null; }
  const later = () => { clearTimeout(timeout); timeout = setTimeout(hide, 150); };
  function show(button, item) {
    hide(); source = button;
    title.textContent = item.text; time.textContent = scheduleTimeLabel(item.schedule);
    detail.textContent = `${item.tag === '其他' ? t('other') : item.tag} · ${t(item.status)} · ${t('scheduleClickEdit')}`;
    popup.hidden = false;
    button.setAttribute('aria-describedby', popup.id);
    const target = button.getBoundingClientRect(), bounds = host.getBoundingClientRect();
    const size = popup.getBoundingClientRect();
    const below = target.bottom - bounds.top + 6;
    const top = below + size.height <= bounds.height - 6 ? below : target.top - bounds.top - size.height - 6;
    popup.style.top = `${Math.max(6, Math.min(top, bounds.height - size.height - 6))}px`;
    popup.style.left = `${Math.max(6, Math.min(target.left - bounds.left, bounds.width - size.width - 6))}px`;
  }
  popup.addEventListener('pointerenter', () => clearTimeout(timeout));
  popup.addEventListener('pointerleave', later);
  return {
    hide, show,
    bind(button, item) {
      button.addEventListener('pointerenter', () => show(button, item));
      button.addEventListener('pointerleave', later);
      button.addEventListener('focus', () => show(button, item));
      button.addEventListener('blur', hide);
      button.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !popup.hidden) { event.preventDefault(); event.stopPropagation(); hide(); }
      });
    },
  };
}
