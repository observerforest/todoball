import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createPrivateIssue } from '../services/feedback/github.js';
import worker from '../services/feedback/worker.js';
import { readFile } from 'node:fs/promises';

const config = { GITHUB_REPOSITORY: 'example/private-support', GITHUB_APP_ID: '123', GITHUB_INSTALLATION_ID: '456' };
const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });

test('GitHub adapter scopes tokens by name then ID, verifies private metadata and makes one create attempt', async () => {
  const requests = [];
  const fetcher = async (url, init) => {
    requests.push({ url, init }); assert.equal(new URL(url).hostname, 'api.github.com'); assert.equal(init.redirect, 'manual');
    if (requests.length === 1) return Response.json({ token: 'metadata-token' }, { status: 201 });
    if (requests.length === 2) return Response.json({ id: 789, private: true, full_name: config.GITHUB_REPOSITORY, archived: false, has_issues: true });
    if (requests.length === 3) return Response.json({ token: 'issues-token' }, { status: 201 });
    if (requests.length === 4) return Response.json({ id: 789, private: true, full_name: config.GITHUB_REPOSITORY, archived: false, has_issues: true });
    return Response.json({ number: 27 }, { status: 201 });
  };
  const number = await createPrivateIssue({ ...config, GITHUB_APP_PRIVATE_KEY: key }, { title: 'Controlled title', body: 'Controlled metadata' }, { fetcher });
  assert.equal(number, 27); assert.equal(requests.length, 5);
  assert.deepEqual(JSON.parse(requests[0].init.body), { repositories: ['private-support'], permissions: { metadata: 'read' } });
  assert.deepEqual(JSON.parse(requests[2].init.body), { repository_ids: [789], permissions: { metadata: 'read', issues: 'write' } });
  assert.equal(requests[4].init.headers.Authorization, 'Bearer issues-token');
  assert.deepEqual(JSON.parse(requests[4].init.body), { title: 'Controlled title', body: 'Controlled metadata' });
});

test('GitHub redirects at every authentication, verification and creation step stop without follow-up', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    for (let redirectAt = 1; redirectAt <= 5; redirectAt++) {
      let calls = 0;
      await assert.rejects(createPrivateIssue({ ...config, GITHUB_APP_PRIVATE_KEY: key }, { title: 'x', body: 'y' }, { fetcher: async (url, init) => {
        calls++;
        // Workers supports manual/follow only. Manual exposes 3xx for explicit rejection.
        assert.equal(init.redirect, 'manual');
        if (calls === redirectAt) return new Response(null, { status, headers: { Location: 'https://example.invalid/untrusted' } });
        return Response.json(url.endsWith('access_tokens') ? { token: 't' } : { id: 789, private: true, full_name: config.GITHUB_REPOSITORY, archived: false, has_issues: true }, { status: url.endsWith('access_tokens') ? 201 : 200 });
      } }));
      assert.equal(calls, redirectAt);
    }
  }
});

test('public, renamed or archived targets and network-unknown creates never trigger fallback or retry', async () => {
  for (const variant of [{ private: false }, { full_name: 'other/repo' }, { archived: true }, { has_issues: false }]) {
    let count = 0;
    await assert.rejects(createPrivateIssue({ ...config, GITHUB_APP_PRIVATE_KEY: key }, { title: 'x', body: 'y' }, { fetcher: async () => {
      count++; return Response.json(count === 1 ? { token: 't' } : { id: 789, private: true, full_name: config.GITHUB_REPOSITORY, archived: false, has_issues: true, ...variant }, { status: count === 1 ? 201 : 200 });
    } }));
    assert.equal(count, 2);
  }
  let creates = 0, calls = 0;
  await assert.rejects(createPrivateIssue({ ...config, GITHUB_APP_PRIVATE_KEY: key }, { title: 'x', body: 'y' }, { fetcher: async (url) => {
    calls++;
    if (url.endsWith('/issues')) { creates++; throw new Error('unknown result'); }
    return Response.json(url.endsWith('access_tokens') ? { token: 't' } : { id: 789, private: true, full_name: config.GITHUB_REPOSITORY, archived: false, has_issues: true }, { status: url.endsWith('access_tokens') ? 201 : 200 });
  } }));
  assert.equal(creates, 1); assert.equal(calls, 5);
});

test('worker stays closed without explicit enablement and complete bindings; example exposes no endpoint or cron', async () => {
  for (const env of [{}, { FEEDBACK_ENABLED: true }, { FEEDBACK_ENABLED: 'true' }]) {
    const response = await worker.fetch(new Request('https://todoball.com/api/feedback', { method: 'POST' }), env);
    assert.equal(response.status, 503);
  }
  const config = JSON.parse(await readFile(new URL('../services/feedback/wrangler.example.json', import.meta.url), 'utf8'));
  assert.equal(config.workers_dev, false); assert.equal(config.preview_urls, false); assert.deepEqual(config.triggers.crons, []);
  assert.ok(!config.routes); assert.equal(config.vars.FEEDBACK_ENABLED, 'false'); assert.equal(config.observability.enabled, false);
});

test('an explicitly invoked cleanup still expires metadata while feedback intake is disabled', async t => {
  const now = 1794312000000, calls = [];
  t.mock.method(Date, 'now', () => now);
  const db = { prepare(sql) { return { bind(cutoff) { calls.push({ sql, cutoff }); return this; }, async run() { return { success: true, meta: { changes: 0 } }; } }; } };
  await worker.scheduled({ cron: '0 * * * *', scheduledTime: now, noRetry() {} }, { FEEDBACK_ENABLED: 'false', FEEDBACK_DB: db });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.cutoff === now && call.sql.startsWith('DELETE FROM ') && call.sql.includes('LIMIT 1000')));
  assert.ok(calls.some(call => call.sql.includes('submissions')));
  assert.ok(calls.some(call => call.sql.includes('rate_limits')));
});
