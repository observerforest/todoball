import { createPopupMenu } from './navigation/menu.js';

/**
 * Keep the selected plan/list behind full-page overlays, preserving their drafts.
 * @param {Record<string, () => void>} focusers Focus callbacks for the five existing page controllers.
 * @param {{onShow?: (name: string) => void}} options Visible-page notification, including keyboard navigation.
 * @returns {{focus: () => void, show: (name: string) => void, dismiss: () => boolean, prepareGhost: () => boolean, basePage: () => string}} Navigation without replacing existing page contents.
 */
export function createWorkspace(focusers, { onShow = () => {} } = {}) {
  const bases = ['schedule', 'todo'], overlays = ['timer', 'protocol', 'settings'];
  const element = id => document.getElementById(id);
  const baseHost = element('workspace-base');
  const menu = createPopupMenu({ trigger: element('more'), popup: element('more-menu') });
  let base = 'schedule', overlay = null, returnTo = null;
  const focus = () => focusers[overlay || base]();
  function render() {
    for (const name of bases) {
      element(`${name}-page`).hidden = base !== name;
      element(`${name}-tab`).setAttribute('aria-selected', String(base === name));
      element(`${name}-tab`).tabIndex = base === name ? 0 : -1;
    }
    for (const name of overlays) {
      element(`${name}-overlay`).hidden = overlay !== name;
      element(`${name}-page`).hidden = overlay !== name;
      element(`${name}-tab`).setAttribute('aria-expanded', String(overlay === name));
    }
    baseHost.inert = !!overlay;
    baseHost.setAttribute('aria-hidden', String(!!overlay));
    onShow(overlay || base);
  }
  function show(name, focusContent = true) {
    menu.close();
    if (bases.includes(name)) { base = name; overlay = null; }
    else if (overlays.includes(name)) {
      returnTo = name === 'timer' ? element('timer-tab') : element('more');
      overlay = name;
    } else return;
    render();
    if (focusContent) focus();
  }
  function dismiss() {
    if (menu.close(true)) return true;
    if (!overlay) return false;
    overlay = null; render();
    (returnTo || element(`${base}-tab`)).focus({ preventScroll: true });
    return true;
  }
  for (const name of [...bases, ...overlays]) element(`${name}-tab`).addEventListener('click', () => show(name));
  for (const [index, name] of bases.entries()) {
    element(`${name}-tab`).addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? bases[0] : event.key === 'End' ? bases.at(-1) : bases[1 - index];
      show(next, false); element(`${next}-tab`).focus();
    });
  }
  document.querySelectorAll('[data-close-page]').forEach(button => button.addEventListener('click', dismiss));
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Tab' || !overlay) return;
    const controls = [...element(`${overlay}-overlay`).querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')]
      .filter(control => !control.disabled && control.tabIndex >= 0 && control.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  render();
  return {
    focus, show, dismiss, basePage: () => base,
    prepareGhost() {
      menu.close();
      if (!overlay) return false;
      overlay = null; base = 'todo'; render(); return true;
    },
  };
}
