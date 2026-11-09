import { droppedSchedule } from './day-tasks.js';
import { dayRange, scheduleTimeLabel } from './model.js';

/**
 * Drag chips onto an elapsed-time axis without invoking native file/window dragging.
 * @param {{viewport:HTMLElement, lanes:HTMLElement, day:()=>string, onDrop:Function, hourHeight:number, inset:number, onDrag?:Function}} options Timeline geometry and shared-task persistence callback.
 * @returns {{bind:Function, cancel:Function}} Pointer capture drag with quarter-hour preview, edge scrolling and Escape cancellation.
 */
export function createTimelineDrop({ viewport, lanes, day, onDrop, hourHeight, inset, onDrag = () => {} }) {
  const ghost = document.createElement('div'); ghost.className = 'schedule-drop-preview'; ghost.hidden = true;
  let drag = null, frame = null, suppressClick = null;
  function placement() {
    if (!drag?.moving) return null;
    const bounds = viewport.getBoundingClientRect(), axis = lanes.getBoundingClientRect();
    if (drag.x < axis.left || drag.x > bounds.right || drag.y < bounds.top || drag.y > bounds.bottom) return null;
    return droppedSchedule(day(), drag.y - axis.top - inset, hourHeight);
  }
  function paint() {
    const value = placement(); ghost.hidden = !value;
    if (!value) return;
    if (!ghost.isConnected) lanes.append(ghost);
    ghost.style.top = `${inset + (value.start - dayRange(day()).start) / 3600000 * hourHeight}px`;
    ghost.style.height = `${hourHeight}px`; ghost.textContent = scheduleTimeLabel(value);
  }
  function animate() {
    if (!drag?.moving) return;
    if (!drag.element.isConnected) { cancel(); return; }
    const bounds = viewport.getBoundingClientRect();
    if (drag.x >= bounds.left && drag.x <= bounds.right && drag.y >= bounds.top && drag.y <= bounds.bottom) {
      if (drag.y < bounds.top + 30) viewport.scrollTop -= 6;
      else if (drag.y > bounds.bottom - 30) viewport.scrollTop += 6;
    }
    paint(); frame = requestAnimationFrame(animate);
  }
  function cancel() {
    cancelAnimationFrame(frame); frame = null; ghost.hidden = true;
    const previous = drag; drag = null;
    if (previous) {
      if (previous.moving) suppressClick = previous.element;
      if (previous.element.hasPointerCapture?.(previous.pointerId)) previous.element.releasePointerCapture(previous.pointerId);
    }
    document.body.classList.remove('planning-drag');
  }
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && drag?.moving) { event.preventDefault(); event.stopPropagation(); cancel(); } }, true);
  window.addEventListener('blur', cancel);
  return { cancel, bind(element, item) {
    element.addEventListener('dragstart', event => event.preventDefault());
    element.addEventListener('click', event => {
      if (suppressClick === element) { suppressClick = null; event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
    element.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      suppressClick = null;
      drag = { id: item.id, element, pointerId: event.pointerId, originX: event.clientX, originY: event.clientY, x: event.clientX, y: event.clientY, moving: false };
      element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', event => {
      if (!drag || drag.element !== element) return;
      drag.x = event.clientX; drag.y = event.clientY;
      if (!drag.moving && Math.hypot(drag.x - drag.originX, drag.y - drag.originY) > 6) {
        drag.moving = true; document.body.classList.add('planning-drag'); onDrag(); animate();
      }
    });
    element.addEventListener('pointerup', () => {
      if (!drag || drag.element !== element) return;
      const value = placement(), id = drag.id; cancel();
      if (value) onDrop(id, value);
    });
    element.addEventListener('pointercancel', cancel);
    element.addEventListener('lostpointercapture', () => { if (drag?.element === element) cancel(); });
  } };
}
