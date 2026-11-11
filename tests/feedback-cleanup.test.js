import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../services/feedback/worker.js';

const now = 1800000000000;
function fixture(t, { age = 0, cron = '0 4 * * *', fail = false } = {}) {
  t.mock.method(Date, 'now', () => now);
  const calls = [];
  const event = { cron, scheduledTime: now - age, noRetry() { calls.push('noRetry'); } };
  const env = { FEEDBACK_ENABLED: 'false', FEEDBACK_DB: { prepare(sql) {
    calls.push(sql);
    return { bind(time) {
      calls.push(time);
      return { async run() {
        if (fail) throw new Error('PRIVATE_PROVIDER_DETAIL');
        return { success: true, meta: { changes: 1 } };
      } };
    } };
  } } };
  return { calls, event, env };
}

test('daily cleanup disables retries first and uses the event cutoff for exactly two bounded deletes', async t => {
  const { calls, event, env } = fixture(t, { age: 5000 });
  await worker.scheduled(event, env);
  assert.equal(calls[0], 'noRetry');
  assert.equal(calls.filter(call => typeof call === 'string' && call.startsWith('DELETE')).length, 2);
  assert.deepEqual(calls.filter(call => typeof call === 'number'), [now - 5000, now - 5000]);
  assert.ok(calls.filter(call => typeof call === 'string' && call.startsWith('DELETE')).every(sql => /expires_at <= \?1.*LIMIT 1000/.test(sql)));
});

test('stale, future and unexpected schedule events do not touch storage', async t => {
  for (const options of [{ age: 900001 }, { age: -1 }, { cron: '0 * * * *' }, { cron: '* * * * *' }]) {
    const { calls, event, env } = fixture(t, options);
    await assert.rejects(worker.scheduled(event, env), /Invalid feedback cleanup event/);
    assert.deepEqual(calls, ['noRetry']);
  }
});

test('missing noRetry or database fails closed', async t => {
  const { calls, event, env } = fixture(t);
  await assert.rejects(worker.scheduled({ ...event, noRetry: undefined }, env));
  assert.deepEqual(calls, []);
  await assert.rejects(worker.scheduled(event, {}));
  assert.deepEqual(calls, ['noRetry']);
});

test('a storage error is sanitized and is not retried in this invocation', async t => {
  const { calls, event, env } = fixture(t, { fail: true });
  await assert.rejects(worker.scheduled(event, env), error => error.message === 'Feedback metadata cleanup incomplete');
  assert.equal(calls[0], 'noRetry');
  assert.equal(calls.filter(call => typeof call === 'string' && call.startsWith('DELETE')).length, 1);
});
