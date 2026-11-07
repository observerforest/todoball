/**
 * Collapse after the pointer leaves, allowing brief exits and safe drag gestures.
 * Keyboard-only expansion stays open until a pointer actually leaves the surface.
 * @param {{host: HTMLElement, document: Document, canCollapse: () => boolean, collapse: () => void}} options Surface and current lifecycle guards.
 * @returns {{refresh: () => void, release: () => void}} Recheck after transitions and release native gestures even when the OS consumes pointerup.
 */
export function bindAutoCollapse({ host, document, canCollapse, collapse }) {
  let outside = false;
  let pressed = false;
  let timeout;
  function pickerOpen() {
    // Native date/select popovers can extend outside the card. Older engines may
    // not support :open, so keep the ordinary pointer behavior there.
    try { return !!document.querySelector('select:open, input:open'); } catch { return false; }
  }
  function cancel() { clearTimeout(timeout); }
  function refresh() {
    cancel();
    if (outside && !pressed && !pickerOpen() && canCollapse()) {
      timeout = setTimeout(() => {
        if (outside && !pressed && !pickerOpen() && canCollapse()) collapse();
      }, 250);
    }
  }
  host.addEventListener('pointerenter', event => {
    outside = false;
    if (event.buttons === 0) pressed = false;
    cancel();
  });
  host.addEventListener('pointerleave', event => {
    if (event.pointerType === 'touch') return;
    if (event.buttons === 0) pressed = false;
    outside = true;
    refresh();
  });
  host.addEventListener('pointermove', event => {
    if (pressed && event.buttons === 0) { pressed = false; refresh(); }
  });
  host.addEventListener('pointerdown', () => { pressed = true; cancel(); });
  const release = () => { pressed = false; refresh(); };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('change', refresh, true);
  document.addEventListener('focusout', refresh, true);
  return { refresh, release };
}
