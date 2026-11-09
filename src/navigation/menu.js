/**
 * Bind a bounded popup menu with pointer dismissal and keyboard focus movement.
 * @param {{trigger: HTMLButtonElement, popup: HTMLElement}} options Existing trigger and menu.
 * @returns {{close: (restoreFocus?: boolean) => boolean}} Dismisses an open menu without changing the current page.
 */
export function createPopupMenu({ trigger, popup }) {
  const choices = () => [...popup.querySelectorAll('button')].filter(button => !button.disabled && !button.hidden);
  function close(restoreFocus = false) {
    if (popup.hidden) return false;
    popup.hidden = true; trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
    return true;
  }
  function open() {
    popup.hidden = false; trigger.setAttribute('aria-expanded', 'true');
    choices()[0]?.focus({ preventScroll: true });
  }
  trigger.addEventListener('click', () => { if (!close()) open(); });
  trigger.addEventListener('keydown', event => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); open(); }
  });
  popup.addEventListener('click', event => { if (event.target.closest('button')) close(); });
  popup.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Tab') { close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = choices(), index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (!popup.contains(event.target) && !trigger.contains(event.target)) close();
  });
  return { close };
}
