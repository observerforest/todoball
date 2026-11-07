import { t } from '../i18n/index.js';
import { BALL_SIZE, panelGeometry } from './geometry.js';

/**
 * Simulate native window bounds inside the browser without accessing desktop data.
 * @param {HTMLElement} host Element containing the morphing surface.
 * @returns {object} Preview window adapter with prepare, finish, drag and ready methods.
 */
export function createPreview(host) {
  document.body.classList.add('preview');
  const frame = document.createElement('div');
  frame.className = 'preview-window';
  host.before(frame);
  frame.append(host);
  const note = document.createElement('p');
  note.className = 'preview-note';
  note.dataset.i18n = 'preview';
  note.textContent = t('preview');
  document.body.append(note);
  let position = { x: Math.max(0, innerWidth - 112), y: Math.max(0, (innerHeight - BALL_SIZE) / 2) };
  let offset = { x: 0, y: 0 };
  let expanded = false;
  let planned = null;
  let normal = null;
  function place(width, height) {
    Object.assign(frame.style, { left: `${position.x}px`, top: `${position.y}px`, width: `${width}px`, height: `${height}px` });
  }
  place(BALL_SIZE, BALL_SIZE);
  return {
    async ready() {
      if (frame.clientWidth !== BALL_SIZE) {
        position = { x: position.x + offset.x, y: position.y + offset.y };
      }
      expanded = false;
      normal = null;
      offset = { x: 0, y: 0 };
      place(BALL_SIZE, BALL_SIZE);
    },
    async prepare(open) {
      if (open) {
        const box = panelGeometry(position, { width: innerWidth, height: innerHeight });
        planned = box;
        return box;
      }
      return { ...offset, width: frame.clientWidth, height: frame.clientHeight };
    },
    async begin(open) {
      if (open && planned) {
        position = { x: planned.left, y: planned.top };
        offset = { x: planned.x, y: planned.y };
        place(planned.width, planned.height);
        planned = null;
      }
    },
    async finish(open) {
      expanded = open;
      if (!open) {
        position = { x: position.x + offset.x, y: position.y + offset.y };
        place(BALL_SIZE, BALL_SIZE);
      }
    },
    async fitGhost(height) {
      if (!expanded) return null;
      if (height !== null && !normal) normal = { left: position.x, top: position.y, width: frame.clientWidth, height: frame.clientHeight, offset: { ...offset } };
      if (height === null && !normal) return null;
      const width = Math.min(normal.width, innerWidth);
      const nextHeight = Math.min(height === null ? normal.height : Math.max(BALL_SIZE, height), innerHeight);
      const origin = height === null ? { x: normal.left, y: normal.top } : position;
      position = { x: Math.max(0, Math.min(innerWidth - width, origin.x)), y: Math.max(0, Math.min(innerHeight - nextHeight, origin.y)) };
      if (height === null) {
        offset = { x: Math.min(normal.offset.x, Math.max(0, width - BALL_SIZE)), y: Math.min(normal.offset.y, Math.max(0, nextHeight - BALL_SIZE)) };
        normal = null;
      }
      place(width, nextHeight);
      return { ...offset, width, height: nextHeight };
    },
    drag(dx, dy) {
      position.x = Math.max(0, Math.min(innerWidth - frame.clientWidth, position.x + dx));
      position.y = Math.max(0, Math.min(innerHeight - frame.clientHeight, position.y + dy));
      place(frame.clientWidth, frame.clientHeight);
    },
    resize() {
      if (!expanded) {
        position.x = Math.max(0, Math.min(innerWidth - BALL_SIZE, position.x));
        position.y = Math.max(0, Math.min(innerHeight - BALL_SIZE, position.y));
        place(BALL_SIZE, BALL_SIZE);
      }
    },
  };
}
