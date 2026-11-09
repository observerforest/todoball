/**
 * Separate explicit timer navigation from a window merely regaining keyboard focus.
 * @param {{timers:object, control:HTMLElement, showPage:Function}} options Timer controller, primary control and overlay navigation callback.
 * @returns {{open:Function,onShow:Function,focus:Function}} Explicit mode navigation and a focus callback that preserves the visible clock.
 */
export function createFocusNavigation({ timers, control, showPage }) {
  let requested = null;
  return {
    open(kind) { requested = kind; try { showPage(); } finally { requested = null; } control.focus({ preventScroll: true }); },
    onShow() { if (requested) timers.openMode(requested); else timers.show(); },
    focus() { control.focus({ preventScroll: true }); },
  };
}
