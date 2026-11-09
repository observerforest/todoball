/**
 * Read visible geometry to catch off-center glyphs and a mismatched action color.
 * @returns {object} Browser-only regression result; makes no DOM or data changes.
 */
export function inspectAddButton() {
  const button = document.querySelector('#add button');
  const icon = button.querySelector('svg');
  const center = rect => [rect.x + rect.width / 2, rect.y + rect.height / 2];
  const [x, y] = center(button.getBoundingClientRect());
  const point = icon && center(icon.getBoundingClientRect());
  const style = getComputedStyle(button);
  return {
    centered: !!point && Math.abs(point[0] - x) < 1 && Math.abs(point[1] - y) < 1,
    circular: button.clientWidth === button.clientHeight && style.borderRadius === '50%',
    blue: style.backgroundColor === (document.documentElement.dataset.theme === 'dark' ? 'rgb(120, 182, 255)' : 'rgb(8, 105, 214)'),
  };
}
