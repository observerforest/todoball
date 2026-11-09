import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseTime } from '../time.mjs';

test('date-only reminders keep the selected date and use the current local hour, minute and second', () => {
  const reference = new Date(2026, 10, 8, 14, 31, 9, 678).getTime();
  assert.equal(parseTime('2030-01-02', reference), new Date(2030, 0, 2, 14, 31, 9).getTime());
  assert.equal(parseTime('  2030-01-02  ', reference), new Date(2030, 0, 2, 14, 31, 9).getTime());
  assert.equal(parseTime('2030-01-02', new Date(2026, 10, 8, 0, 0, 0, 999).getTime()), new Date(2030, 0, 2).getTime());
});

test('explicit local times and offsets do not inherit any part of the operation clock', () => {
  const reference = new Date(2026, 10, 8, 14, 31, 9, 678).getTime();
  assert.equal(parseTime('2030-01-02T09:45', reference), new Date(2030, 0, 2, 9, 45).getTime());
  assert.equal(parseTime('2030-01-02 09:45:12.123', reference), new Date(2030, 0, 2, 9, 45, 12, 123).getTime());
  assert.equal(parseTime('2030-01-02T09:45:12.123+08:00', reference), Date.UTC(2030, 0, 2, 1, 45, 12, 123));
  assert.equal(parseTime(null, reference), null);
  assert.equal(parseTime(undefined, reference), null);
});

test('date-only reminders reject invalid calendar dates and invalid reference clocks', () => {
  for (const input of ['2030-02-30', '2030-13-02', 'not-a-date']) assert.throws(() => parseTime(input), /看不懂的时间/);
  assert.throws(() => parseTime('2030-01-02', NaN), /看不懂的时间/);
});

test('date-only uses the target date local offset and rejects nonexistent DST wall times', () => {
  const moduleUrl = new URL('../time.mjs', import.meta.url).href;
  const code = `
    import assert from 'node:assert/strict';
    import { parseTime } from ${JSON.stringify(moduleUrl)};
    const reference = new Date(2030, 0, 2, 14, 31, 9, 678).getTime();
    assert.equal(parseTime('2030-07-02', reference), new Date(2030, 6, 2, 14, 31, 9).getTime());
    for (const minute of [0, 30]) {
      const beforeGap = new Date(2030, 0, 2, 2, minute, 0).getTime();
      assert.throws(() => parseTime('2030-03-10', beforeGap), /看不懂的时间/);
    }
    const beforeOverlap = new Date(2030, 0, 2, 1, 30, 0).getTime();
    assert.equal(parseTime('2030-11-03', beforeOverlap), Date.parse('2030-11-03T01:30:00-04:00'));
    const afterOverlap = new Date(2030, 0, 2, 2, 0, 0).getTime();
    assert.equal(parseTime('2030-11-03', afterOverlap), Date.parse('2030-11-03T02:00:00-05:00'));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8', timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr || String(result.error || 'child failed'));
});
