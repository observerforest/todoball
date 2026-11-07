export const BALL_SIZE = 56;
export const PANEL_WIDTH = 340;
export const PANEL_HEIGHT = 500;

/**
 * Fit the panel around the collapsed window while keeping its ball on screen.
 * @param {{x: number, y: number}} ball Collapsed window position in CSS pixels.
 * @param {{width: number, height: number}} viewport Available preview area.
 * @returns {{left: number, top: number, x: number, y: number, width: number, height: number}} Panel bounds and ball offset.
 */
export function panelGeometry(ball, viewport) {
  const width = Math.min(PANEL_WIDTH, viewport.width);
  const height = Math.min(PANEL_HEIGHT, viewport.height);
  const bx = Math.max(0, Math.min(ball.x, viewport.width - BALL_SIZE));
  const by = Math.max(0, Math.min(ball.y, viewport.height - BALL_SIZE));
  const left = Math.max(0, Math.min(bx, viewport.width - width));
  const top = Math.max(0, Math.min(by, viewport.height - height));
  return { left, top, x: bx - left, y: by - top, width, height };
}
