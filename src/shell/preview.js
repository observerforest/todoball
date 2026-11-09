import { t } from '../i18n/index.js';
import { BALL_SIZE, clampPosition, collapsedGeometry, panelGeometry } from './geometry.js';

/**
 * Simulate native window bounds inside the browser without accessing desktop data.
 * @param {HTMLElement} host Element containing the morphing surface.
 * @param {{onRestore?: () => void}} options Callback for the preview's tray substitute.
 * @returns {object} Preview window adapter with prepare, finish, minimize, drag and ready methods.
 */
export function createPreview(host, { onRestore = () => {} } = {}) {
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
  const restore = document.createElement('button');
  restore.type = 'button'; restore.className = 'preview-restore'; restore.hidden = true;
  restore.dataset.i18n = 'restorePreview'; restore.textContent = t('restorePreview');
  restore.addEventListener('click', onRestore);
  document.body.append(restore);
  let position = { x: Math.max(0, innerWidth - 112), y: Math.max(0, (innerHeight - BALL_SIZE) / 2) };
  let offset = { x: 0, y: 0 };
  let expanded = false;
  let panelPlaced = false;
  let planned = null;
  let normal = null;
  let collapsed = collapsedGeometry(null);
  const viewport = () => ({ width: innerWidth, height: innerHeight });
  const fitCollapsed = () => ({ width: Math.min(collapsed.width, innerWidth), height: Math.min(collapsed.height, innerHeight) });
  function place(width, height) {
    Object.assign(frame.style, { left: `${position.x}px`, top: `${position.y}px`, width: `${width}px`, height: `${height}px` });
  }
  place(BALL_SIZE, BALL_SIZE);
  return {
    async setMinimized(minimized) {
      frame.hidden = minimized;
      frame.inert = minimized;
      restore.hidden = !minimized;
      if (minimized) restore.focus({ preventScroll: true });
    },
    async ready(geometry = collapsed) {
      collapsed = geometry;
      if (panelPlaced) {
        position = { x: position.x + offset.x, y: position.y + offset.y };
      }
      expanded = false;
      panelPlaced = false;
      normal = null;
      offset = { x: 0, y: 0 };
      const size = fitCollapsed();
      position = clampPosition(position, viewport(), size);
      place(size.width, size.height);
    },
    async prepare(open, geometry = collapsed, capture = false) {
      collapsed = geometry;
      if (open) {
        const box = panelGeometry(position, viewport(), collapsed, capture);
        planned = box;
        return box;
      }
      offset = clampPosition(offset, { width: frame.clientWidth, height: frame.clientHeight }, collapsed);
      return { ...offset, width: frame.clientWidth, height: frame.clientHeight };
    },
    async begin(open) {
      if (open && planned) {
        position = { x: planned.left, y: planned.top };
        offset = { x: planned.x, y: planned.y };
        place(planned.width, planned.height);
        panelPlaced = true;
        planned = null;
      }
    },
    async finish(open, geometry = collapsed) {
      collapsed = geometry;
      if (!open) {
        if (panelPlaced) position = { x: position.x + offset.x, y: position.y + offset.y };
        const size = fitCollapsed();
        position = clampPosition(position, viewport(), size);
        offset = { x: 0, y: 0 };
        place(size.width, size.height);
        panelPlaced = false;
      }
      expanded = open;
    },
    async finishCapture() { /* A browser preview cannot focus another desktop application. */ },
    async fitGhost(height) {
      if (!expanded) return null;
      if (height !== null && !normal) normal = { left: position.x, top: position.y, width: frame.clientWidth, height: frame.clientHeight, offset: { ...offset } };
      if (height === null && !normal) return null;
      const width = Math.min(normal.width, innerWidth);
      const nextHeight = Math.min(height === null ? normal.height : Math.max(BALL_SIZE, height), innerHeight);
      const origin = height === null ? { x: normal.left, y: normal.top } : position;
      position = { x: Math.max(0, Math.min(innerWidth - width, origin.x)), y: Math.max(0, Math.min(innerHeight - nextHeight, origin.y)) };
      if (height === null) {
        offset = clampPosition(normal.offset, { width, height: nextHeight }, collapsed);
        normal = null;
      }
      place(width, nextHeight);
      return { ...offset, width, height: nextHeight };
    },
    drag(dx, dy) {
      position = clampPosition({ x: position.x + dx, y: position.y + dy }, viewport(), { width: frame.clientWidth, height: frame.clientHeight });
      place(frame.clientWidth, frame.clientHeight);
    },
    resize() {
      if (!expanded) {
        const size = fitCollapsed();
        position = clampPosition(position, viewport(), size);
        place(size.width, size.height);
      }
    },
  };
}
