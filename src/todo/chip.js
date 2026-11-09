import { t } from '../i18n/index.js';
import { tagColor } from './tag-color.js';
import { createItemActions } from './item-actions.js';

/**
 * Place chip actions above their anchor in the card, outside scrollable trays.
 * @param {{host:HTMLElement, onAction:Function}} options Card surface and shared task dispatcher.
 * @returns {{bind:Function, hide:Function}} Bind newly rendered chips; hide before replacing their list.
 */
export function createChipActions({ host, onAction }) {
  const layer = document.createElement('div'); layer.className = 'chip-actions-layer'; layer.hidden = true; host.append(layer);
  let anchor = null, timeout, returningFocus = false;
  function hide() { clearTimeout(timeout); layer.hidden = true; anchor = null; }
  function deferHide() { timeout = setTimeout(() => { if (!layer.contains(document.activeElement)) hide(); }, 160); }
  function show(element, item) {
    clearTimeout(timeout); anchor = element;
    layer.replaceChildren(createItemActions(item, (id, action) => { hide(); onAction(id, action); })); layer.hidden = false;
    const bounds = host.getBoundingClientRect(), rect = element.getBoundingClientRect();
    layer.style.left = `${Math.max(8, Math.min(bounds.width - layer.offsetWidth - 8, rect.right - bounds.left - layer.offsetWidth))}px`;
    layer.style.top = `${Math.max(8, rect.top - bounds.top - layer.offsetHeight - 4)}px`;
  }
  layer.addEventListener('pointerenter', () => clearTimeout(timeout));
  layer.addEventListener('pointerleave', deferHide);
  layer.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); const button = anchor?.querySelector('.chip-title');
      hide(); returningFocus = true; button?.focus(); returningFocus = false;
    }
  });
  layer.addEventListener('focusout', event => { if (!layer.contains(event.relatedTarget)) hide(); });
  host.addEventListener('scroll', hide, true);
  document.addEventListener('pointerdown', event => { if (!layer.contains(event.target) && !anchor?.contains(event.target)) hide(); });
  return { hide, bind(element, item) {
    element.addEventListener('pointerenter', () => show(element, item));
    element.addEventListener('pointerleave', deferHide);
    element.addEventListener('focusin', () => { if (!returningFocus) show(element, item); });
    element.addEventListener('focusout', event => { if (!element.contains(event.relatedTarget) && !layer.contains(event.relatedTarget)) hide(); });
    element.addEventListener('keydown', event => {
      if (event.key === 'ArrowUp') { event.preventDefault(); show(element, item); layer.querySelector('button')?.focus(); }
    });
  } };
}

/**
 * Render a compact task with a completion circle and a draggable, editable title.
 * @param {{item:object, completing:boolean, onAction:Function, actions:object, bindDrag?:Function}} options Existing task commands and optional timeline drag binding.
 * @returns {HTMLElement} Compact task chip, with external content inserted as text only.
 */
export function createTaskChip({ item, completing, onAction, actions, bindDrag }) {
  const chip = document.createElement('div'); chip.className = `task-chip tag-${tagColor(item.tag)}${completing ? ' is-completing' : ''}`;
  const check = document.createElement('button'); check.type = 'button'; check.className = 'chip-check';
  check.title = t('done'); check.setAttribute('aria-label', `${t('done')}: ${item.text}`); check.textContent = completing ? '✓' : '';
  check.onclick = () => onAction(item.id, 'done');
  const title = document.createElement('button'); title.type = 'button'; title.className = 'chip-title'; title.textContent = item.text;
  title.title = `${item.text} · ${t('dragToPlan')}`; title.setAttribute('aria-label', `${t('scheduleAdd')}: ${item.text}`);
  title.onclick = () => onAction(item.id, 'schedule');
  chip.append(check, title); actions.bind(chip, item); bindDrag?.(title, item); return chip;
}
