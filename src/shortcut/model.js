export const DEFAULT_SHORTCUT = 'Alt+Shift+KeyT';
const MODIFIERS = ['Control', 'Alt', 'Shift', 'Super'];
const KEYS = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Space)$/;

/**
 * Normalize a stored or native shortcut into the same physical-key format.
 * @param {unknown} value Shortcut string with modifiers before one letter, digit, F key or Space.
 * @returns {string|null} Canonical shortcut, or null for unsupported/unmodified keys.
 */
export function normalizeShortcut(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('+').map(part => part.trim());
  let key = parts.pop();
  if (/^[a-z]$/i.test(key)) key = `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) key = `Digit${key}`;
  if (!KEYS.test(key)) return null;
  const aliases = { control: 'Control', ctrl: 'Control', alt: 'Alt', option: 'Alt', shift: 'Shift', super: 'Super', meta: 'Super', command: 'Super', cmd: 'Super' };
  const modifiers = parts.map(part => aliases[part.toLowerCase()]);
  if (modifiers.some(modifier => !modifier) || !modifiers.some(modifier => modifier !== 'Shift')) return null;
  return [...MODIFIERS.filter(modifier => modifiers.includes(modifier)), key].join('+');
}

/**
 * Capture a physical key combination without relying on keyboard layout text.
 * @param {KeyboardEvent|object} event Keyboard event.
 * @returns {string|null} Canonical shortcut; modifier-only and unsupported keys return null.
 */
export function shortcutFromEvent(event) {
  if (event.isComposing || event.repeat) return null;
  const modifiers = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);
  return normalizeShortcut([...modifiers, event.code].join('+'));
}

/**
 * Render a shortcut for the current platform.
 * @param {string|null} shortcut Canonical shortcut.
 * @param {boolean} mac Whether to show Mac modifier symbols.
 * @returns {string} Human-readable key labels, or an em dash when inactive.
 */
export function formatShortcut(shortcut, mac = false) {
  if (!shortcut) return '—';
  const labels = mac ? { Control: '⌃', Alt: '⌥', Shift: '⇧', Super: '⌘' } : { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Super: 'Win' };
  return shortcut.split('+').map(part => labels[part] || part.replace(/^Key|^Digit/, '')).join(' + ');
}
