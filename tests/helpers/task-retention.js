import assert from 'node:assert/strict';

const DAY = 86_400_000;

/** Build the same v1 file for a desktop save and each MCP implementation. */
export function retentionFixture(now) {
  return {
    version: 1,
    items: [
      { id: 'live', text: 'before', updatedAt: now - 31 * DAY, extension: { retain: 'live' } },
      {
        id: 'recent', text: 'recent deletion', deleted: true, updatedAt: now - 29 * DAY,
        extension: { retain: 'recent' },
        schedule: { start: 1, end: 2, color: 'blue', extra: ['nested', 7] },
      },
      {
        id: 'expired', text: 'expired deletion', deleted: true, updatedAt: now - 31 * DAY,
        extension: { bodyFile: 'expired-body.txt' },
        schedule: { start: 1, end: 2, color: 'blue', extra: ['expired-schedule-value'] },
      },
    ],
  };
}

/** Check the persisted JSON after the live task's text is edited. */
export function assertRetentionAfterEdit(raw) {
  const { items } = JSON.parse(raw);
  assert.deepEqual(items.map(item => item.id).sort(), ['live', 'recent']);
  const live = items.find(item => item.id === 'live');
  assert.equal(live.text, 'after');
  assert.deepEqual(live.extension, { retain: 'live' });
  const recent = items.find(item => item.id === 'recent');
  assert.equal(recent.deleted, true);
  assert.deepEqual(recent.extension, { retain: 'recent' });
  assert.deepEqual(recent.schedule.extra, ['nested', 7]);
  assert.doesNotMatch(raw, /expired-body\.txt|expired-schedule-value|expired deletion/);
}
