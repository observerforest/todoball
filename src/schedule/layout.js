/**
 * @typedef {{id: string|number, start: number, end: number}} ScheduleEvent
 * @typedef {{id: string|number, start: number, end: number, column: number, columns: number, left: number, width: number, top: number, height: number, clippedStart: boolean, clippedEnd: boolean}} PositionedEvent
 */

const DEFAULT_MIN_WIDTH = 72;
const DEFAULT_GAP = 4;

function compareIds(a, b) {
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Arrange events in the fewest side-by-side columns within each connected overlap
 * group. Touching endpoints do not overlap. Groups grow beyond availableWidth
 * only when keeping every column at minWidth requires horizontal scrolling.
 * @param {ScheduleEvent[]} events Events to position; invalid entries are ignored and input objects are never changed.
 * @param {{start: number, end: number, availableWidth: number, minWidth?: number, gap?: number}} options Visible time range and pixel sizing. A zero or invalid availableWidth falls back to minWidth; invalid ranges return no events.
 * @returns {{events: PositionedEvent[], width: number}} Deterministically ordered positions. start/end retain original timestamps, clippedStart/clippedEnd are flags, top/height are visible-range fractions, and horizontal sizes are pixels.
 */
export function layoutDayEvents(events, options = {}) {
  const { start, end, availableWidth, minWidth = DEFAULT_MIN_WIDTH, gap = DEFAULT_GAP } = options ?? {};
  const minimum = Number.isFinite(minWidth) && minWidth > 0 ? minWidth : DEFAULT_MIN_WIDTH;
  const spacing = Number.isFinite(gap) && gap >= 0 ? gap : DEFAULT_GAP;
  const viewport = Number.isFinite(availableWidth) && availableWidth > 0
    ? Math.max(availableWidth, minimum) : minimum;
  const duration = end - start;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(duration) || duration <= 0) {
    return { events: [], width: viewport };
  }

  const visible = (Array.isArray(events) ? events : [])
    .filter(event => event && (
      typeof event.id === 'string' && event.id.length > 0 || Number.isFinite(event.id)
    ) && Number.isFinite(event.start) && Number.isFinite(event.end)
      && event.end > event.start && event.start < end && event.end > start)
    .map(event => ({
      id: event.id, start: event.start, end: event.end,
      from: Math.max(start, event.start), until: Math.min(end, event.end),
    }))
    .sort((a, b) => a.from - b.from || b.until - a.until || compareIds(a.id, b.id));

  const positioned = [];
  let totalWidth = viewport;
  let group = [];
  let columnEnds = [];
  let groupEnd = -Infinity;

  function finishGroup() {
    if (!group.length) return;
    const columns = columnEnds.length;
    const groupWidth = Math.max(viewport, columns * minimum + (columns - 1) * spacing);
    const width = (groupWidth - (columns - 1) * spacing) / columns;
    totalWidth = Math.max(totalWidth, groupWidth);
    for (const event of group) {
      positioned.push({
        id: event.id, start: event.start, end: event.end,
        column: event.column, columns,
        left: event.column * (width + spacing), width,
        top: (event.from - start) / duration,
        height: (event.until - event.from) / duration,
        clippedStart: event.start < start,
        clippedEnd: event.end > end,
      });
    }
    group = [];
    columnEnds = [];
    groupEnd = -Infinity;
  }

  for (const event of visible) {
    if (event.from >= groupEnd) finishGroup();
    const availableColumn = columnEnds.findIndex(until => until <= event.from);
    const column = availableColumn < 0 ? columnEnds.length : availableColumn;
    columnEnds[column] = event.until;
    group.push({ ...event, column });
    groupEnd = Math.max(groupEnd, event.until);
  }
  finishGroup();
  return { events: positioned, width: totalWidth };
}
