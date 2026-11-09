/**
 * Check the open status selector's icon alignment and bounded menu width.
 * @returns {object} Read-only geometry checks with All and its status menu open.
 */
export function inspectStatusSelector() {
  const trigger = document.querySelector('.status-trigger');
  const icon = trigger.querySelector('svg');
  const button = trigger.getBoundingClientRect();
  const graphic = icon?.getBoundingClientRect();
  const menu = document.querySelector('.status-menu').getBoundingClientRect();
  return {
    centeredArrow: !!graphic && Math.abs(graphic.y + graphic.height / 2 - button.y - button.height / 2) < 1,
    cleanLabel: !/[⌃⌄]/u.test(trigger.textContent),
    compactMenu: menu.width > 0 && menu.width <= 128,
  };
}
