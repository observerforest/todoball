const ICONS = {
  play: [['path', { d: 'm8 4 12 8-12 8z' }]],
  pause: [['path', { d: 'M8 5v14M16 5v14' }]],
  stop: [['rect', { x: 5, y: 5, width: 14, height: 14, rx: 2 }]],
  done: [['path', { d: 'm4 12 5 5L20 6' }]],
  removeSchedule: [['rect', { x: 3, y: 5, width: 18, height: 16, rx: 2 }], ['path', { d: 'M7 3v4M17 3v4M3 11h18M8 16h8' }]],
  schedule: [['rect', { x: 3, y: 5, width: 18, height: 16, rx: 2 }], ['path', { d: 'M7 3v4M17 3v4M3 11h18M8 15h3M8 18h6' }]],
  remind: [['path', { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4' }]],
  clearReminder: [['path', { d: 'm3 3 18 18M6 6c0 1-.1 1.4 0 2 0 7-3 7-3 9h14M10 2.3A6 6 0 0 1 18 8c0 2 .3 3.4.8 4.5M10 21h4' }]],
  pending: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9 8v8M15 8v8' }]],
  todo: [['path', { d: 'm9 5-6 6 6 6M3 11h11a6 6 0 0 1 6 6v2' }]],
  cancelled: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'm6 6 12 12' }]],
  delete: [['path', { d: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7' }]],
};

/**
 * Create a directly clickable task action with a localized hover hint and accessible name.
 * @param {{action: string, label: string, onClick: () => void}} options Known action icon, translated meaning, and existing task action.
 * @returns {HTMLButtonElement} An icon button; the title exposes its meaning on hover.
 */
export function createItemAction({ action, label, onClick }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'item-action';
  button.title = label;
  button.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [tag, attributes] of ICONS[action]) {
    const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, String(value));
    svg.append(shape);
  }
  button.append(svg);
  button.onclick = onClick;
  return button;
}
