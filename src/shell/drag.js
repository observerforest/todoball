/**
 * Distinguish a click from a drag for either the bubble or the card header.
 * @param {HTMLElement} element Drag handle.
 * @param {(dx: number, dy: number) => void} move Move handler; native callers start OS dragging.
 * @param {() => void} click Optional action for a click with no drag.
 * @returns {void} Installs pointer handlers with cancellation and capture cleanup.
 */
export function bindDrag(element, move, click = () => {}) {
  let pointer = null;
  let suppressClick = false;
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('.tools')) return;
    const control = event.target.closest('button, input, select, textarea, a');
    if (control && control !== element) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
    suppressClick = false;
    element.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointermove', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (!pointer.dragged && Math.hypot(dx, dy) < 4) return;
    pointer.dragged = true;
    suppressClick = true;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    move(dx, dy);
  });
  const end = () => { pointer = null; };
  element.addEventListener('pointerup', end);
  element.addEventListener('pointercancel', end);
  element.addEventListener('lostpointercapture', end);
  element.addEventListener('click', (event) => {
    if (suppressClick) { event.preventDefault(); suppressClick = false; return; }
    click();
  });
}
