const COLORS = ['blue', 'purple', 'orange', 'green', 'cyan', 'rose'];

/**
 * Pick a stable display color without adding a field to saved tasks.
 * @param {string} tag Existing group name.
 * @returns {string} One of the six accessible theme palette names.
 */
export function tagColor(tag) {
  let hash = 0;
  for (const point of String(tag)) hash = (Math.imul(hash, 31) + point.codePointAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}
