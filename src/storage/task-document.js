const ROOT_FIELDS = new Set(['version', 'items']);
const ITEM_FIELDS = new Set(['id', 'text', 'tag', 'status', 'createdAt', 'updatedAt', 'remindAt',
  'notified', 'deleted', 'schedule', 'appleReminder', 'phoneReminderAt']);
const SCHEDULE_FIELDS = new Set(['start', 'end', 'color']);

/** @param {unknown} error Native rejection or JS Error. @returns {boolean} Whether the installed client needs updating. */
export function isNewerTaskSchema(error) {
  return String(error).includes('task_schema_newer');
}

/**
 * Check the file version before interpreting the task schema, including its items array.
 * @param {string} raw Persisted JSON text.
 * @returns {object} Supported document; rejects future schemas and unreadable files.
 */
export function parseTaskDocument(raw) {
  let doc;
  try { doc = JSON.parse(raw); } catch { throw Error('data_not_ready'); }
  if (typeof doc?.version === 'number' && doc.version > 1) throw Error('task_schema_newer');
  if (!Array.isArray(doc?.items)) throw Error('data_not_ready');
  return doc;
}

// Slice direct children of already validated JSON. Copying the source of an
// unknown value also preserves numbers that cannot be represented by a JS Number.
function* children(raw) {
  const tokens = /"(?:[^"\\]|\\.)*"|[\[\]{}:,]|[^\s\[\]{}:,"]+/g;
  const next = () => tokens.exec(raw);
  const object = next()[0] === '{';
  let token = next();
  while (token[0] !== '}' && token[0] !== ']') {
    let key;
    if (object) {
      key = JSON.parse(token[0]);
      next(); // Colon following the member name.
      token = next();
    }
    const start = token.index;
    let depth = 0;
    do {
      if (token[0] === '[' || token[0] === '{') depth++;
      if (token[0] === ']' || token[0] === '}') depth--;
      if (depth > 0) token = next();
    } while (depth > 0);
    yield [key, raw.slice(start, tokens.lastIndex)];
    token = next();
    if (token[0] === ',') token = next();
  }
}

function objectFields(raw) {
  return raw?.trimStart().startsWith('{') ? new Map(children(raw)) : new Map();
}

// Only the named fields belong to this writer. Everything else comes from the
// same disk snapshot used for the atomic compare-and-swap.
function encodeObject(original, managed, values, depth, replacements = new Map()) {
  const fields = new Map(original);
  for (const key of managed) {
    const value = replacements.get(key) ?? JSON.stringify(values[key]);
    if (value === undefined) fields.delete(key);
    else fields.set(key, value);
  }
  if (!fields.size) return '{}';
  const indent = ' '.repeat(depth);
  const lines = Array.from(fields, ([key, value]) => indent + ' ' + JSON.stringify(key) + ': ' + value);
  return '{\n' + lines.join(',\n') + '\n' + indent + '}';
}

function encodeItem(item, previous) {
  const fields = objectFields(previous);
  const schedule = objectFields(fields.get('schedule'));
  const hasExtensions = [...schedule.keys()].some(key => !SCHEDULE_FIELDS.has(key));
  const replacements = new Map();
  if (item.schedule || hasExtensions) {
    replacements.set('schedule', encodeObject(schedule, SCHEDULE_FIELDS, item.schedule ?? {}, 3));
  }
  return encodeObject(fields, ITEM_FIELDS, item, 2, replacements);
}

/**
 * Serialize fields owned by this version over the exact current disk snapshot.
 * @param {string|null} raw Original task JSON, or null for a newly created file.
 * @param {{version:number,items:object[]}} candidate Edited supported tasks in display/merge order.
 * @returns {string} Writable JSON, including opaque document, task and schedule extensions.
 */
export function serializeTaskDocument(raw, candidate) {
  const previous = raw == null ? null : parseTaskDocument(raw);
  const root = objectFields(raw);
  const byId = new Map();
  const opaqueRows = [];
  if (previous) {
    let index = 0;
    for (const [, value] of children(root.get('items'))) {
      const item = previous.items[index++];
      if (item?.id == null || typeof item.text !== 'string') { opaqueRows.push(value); continue; }
      const id = String(item.id);
      const updatedAt = Number(item.updatedAt ?? item.at ?? 0);
      if (!byId.has(id) || updatedAt > byId.get(id).updatedAt) byId.set(id, { updatedAt, value });
    }
  }
  const items = candidate.items.map(item => encodeItem(item, byId.get(String(item.id))?.value));
  const rows = items.concat(opaqueRows);
  const serialized = rows.length ? '[\n  ' + rows.join(',\n  ') + '\n ]' : '[]';
  return encodeObject(root, ROOT_FIELDS, candidate, 0, new Map([['items', serialized]]));
}
