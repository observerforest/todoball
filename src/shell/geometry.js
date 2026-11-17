export const BALL_SIZE = 56;
export const CAPSULE_WIDTH = 280;
export const PANEL_WIDTH = 360;
export const PANEL_HEIGHT = 620;
export const CAPTURE_HEIGHT = 80;

/**
 * Choose the collapsed window bounds without changing any persisted timer data.
 * @param {object|null} display Active, paused or unread completed timer presentation.
 * @returns {{width: number, height: number}} Logical window size including the shadow inset.
 */
export function collapsedGeometry(display) {
  return { width: display ? CAPSULE_WIDTH : BALL_SIZE, height: BALL_SIZE };
}

/**
 * Keep the complete window inside the available work area after a drag or resize.
 * @param {{x: number, y: number}} position Requested logical position.
 * @param {{width: number, height: number}} viewport Available work area.
 * @param {{width: number, height: number}} size Window dimensions.
 * @returns {{x: number, y: number}} Clamped top-left position.
 */
export function clampPosition(position, viewport, size) {
  return {
    x: Math.max(0, Math.min(position.x, viewport.width - size.width)),
    y: Math.max(0, Math.min(position.y, viewport.height - size.height)),
  };
}

/**
 * Anchor a collapsed surface through native host resizing during the panel morph.
 * @param {{width: number, height: number}} size Desired collapsed window dimensions.
 * @param {{x: number, y: number, width: number, height: number}} [box] Expanded host bounds and collapsed offset.
 * @returns {object} Inline styles for the visible surface, including the shadow inset.
 */
export function collapsedSurface(size, box = { x: 0, y: 0, ...size }) {
  const width = Math.min(size.width, box.width);
  const height = Math.min(size.height, box.height);
  const x = Math.max(0, Math.min(box.x, box.width - width));
  const y = Math.max(0, Math.min(box.y, box.height - height));
  return {
    left: `max(6px, calc((100% - ${width}px) * ${box.width > width ? x / (box.width - width) : 0} + 6px))`,
    top: `max(6px, calc((100% - ${height}px) * ${box.height > height ? y / (box.height - height) : 0} + 6px))`,
    width: `${width - 12}px`, height: `${height - 12}px`, borderRadius: '22px',
  };
}

/**
 * Fit the panel around the collapsed window while keeping its ball on screen.
 * @param {{x: number, y: number}} ball Collapsed window position in CSS pixels.
 * @param {{width: number, height: number}} viewport Available preview area.
 * @param {{width: number, height: number}} [collapsed] Collapsed window size; defaults to the idle ball.
 * @param {boolean} [capture=false] Use the short input surface while retaining the ball anchor.
 * @returns {{left: number, top: number, x: number, y: number, width: number, height: number}} Panel bounds and ball offset.
 */
export function panelGeometry(ball, viewport, collapsed = collapsedGeometry(null), capture = false) {
  const width = Math.min(PANEL_WIDTH, viewport.width);
  const height = Math.min(capture ? CAPTURE_HEIGHT : PANEL_HEIGHT, viewport.height);
  const { x: bx, y: by } = clampPosition(ball, viewport, collapsed);
  const left = Math.max(0, Math.min(bx, viewport.width - width));
  const top = Math.max(0, Math.min(by, viewport.height - height));
  return { left, top, x: bx - left, y: by - top, width, height };
}
