import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { createFeedbackStore } from '../services/feedback/store.js';
import worker from '../services/feedback/worker.js';

const sqliteAvailable = spawnSync('sqlite3', ['--version']).status === 0;

// Exercise production SQL in an isolated real SQLite file, not the user's D1 account.
function database(path) {
  function execute(sql, values) {
    const literal = value => value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
    const bound = sql.replace(/\?(\d+)/g, (_, index) => literal(values[Number(index) - 1]));
    return JSON.parse(execFileSync('sqlite3', ['-json', path, `${bound}; SELECT changes() AS changes;`], { encoding: 'utf8' }).trim().split('\n').at(-1));
  }
  return { prepare(sql) { let values = []; return {
    bind(...args) { values = args; return this; },
    async run() { return { success: true, meta: { changes: execute(sql, values)[0].changes } }; },
    async first() {
      const literal = value => typeof value === 'number' ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
      const bound = sql.replace(/\?(\d+)/g, (_, index) => literal(values[Number(index) - 1]));
      const result = execFileSync('sqlite3', ['-json', path, bound], { encoding: 'utf8' }); return result.trim() ? JSON.parse(result)[0] : null;
    },
  }; } };
}

test('D1 SQL claims once, caps counters atomically, stores only allowed metadata and cleans expired rows', { skip: !sqliteAvailable && 'sqlite3 is required for this local integration test' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'todoball-feedback-sql-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'test.sqlite');
  execFileSync('sqlite3', [path], { input: await readFile(new URL('../services/feedback/schema.sql', import.meta.url), 'utf8') });
  const db = database(path), store = createFeedbackStore(db), now = 1000000;
  const claims = await Promise.all(Array.from({ length: 8 }, () => store.claim('test-id', now)));
  assert.equal(claims.filter(Boolean).length, 1);
  assert.deepEqual(Object.keys(await store.get('test-id')).sort(), ['created_at', 'email_status', 'expires_at', 'issue_number', 'issue_status', 'submission_id'].sort());
  assert.equal((await store.get('test-id')).email_status, 'pending');
  await store.email('test-id', 'accepted'); await store.issue('test-id', 'created', 42);
  assert.equal((await store.get('test-id')).issue_number, 42);
  const outcomes = await Promise.all(Array.from({ length: 9 }, () => store.consume('opaque-key', now, 5, now + 600000)));
  assert.equal(outcomes.filter(Boolean).length, 5);
  await store.cleanup(now + 600000); assert.ok(await store.get('test-id'));
  await store.cleanup(now + 86400000); assert.equal(await store.get('test-id'), null);
  const counts = JSON.parse(execFileSync('sqlite3', ['-json', path, 'SELECT count(*) AS count FROM rate_limits'], { encoding: 'utf8' })); assert.equal(counts[0].count, 0);
});

test('worker integrates real temporary SQL with fake mail and GitHub without leaking raw feedback', { skip: !sqliteAvailable && 'sqlite3 is required for this local integration test' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'todoball-feedback-worker-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'test.sqlite');
  execFileSync('sqlite3', [path], { input: await readFile(new URL('../services/feedback/schema.sql', import.meta.url), 'utf8') });
  const sent = [], requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url.startsWith('https://api.github.com/'));
    requests.push({ url, init });
    if (url.endsWith('/access_tokens')) return Response.json({ token: 'fake-test-token' }, { status: 201 });
    if (url.endsWith('/issues')) return Response.json({ number: 81 }, { status: 201 });
    return Response.json({ id: 987, private: true, full_name: 'example/private-support', archived: false, has_issues: true });
  });
  const env = { FEEDBACK_ENABLED: 'true', FEEDBACK_DB: database(path), RATE_LIMIT_SECRET: 'test-only-service-key-at-least-32-characters', SEND_EMAIL: { send: async value => { sent.push(value); return { messageId: 'fake-receipt' }; } }, GITHUB_REPOSITORY: 'example/private-support', GITHUB_APP_ID: '123', GITHUB_INSTALLATION_ID: '456', GITHUB_APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }) };
  const input = { submission_id: '11111111-1111-4111-8111-111111111111', created_at: new Date().toISOString(), category: 'suggestion', area: 'capture', message: 'PRIVATE_TEST_DESCRIPTION', contact_email: 'synthetic@example.test', include_environment: false, language: 'en' };
  const request = () => new Request('https://todoball.com/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.2' }, body: JSON.stringify(input) });
  const response = await worker.fetch(request(), env);
  assert.equal(response.status, 200); assert.equal((await response.json()).status, 'accepted');
  assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.equal(sent.length, 1); assert.equal(requests.length, 5);
  const dbDump = execFileSync('sqlite3', [path, '.dump'], { encoding: 'utf8' });
  for (const text of [input.message, input.contact_email, '192.0.2.2']) { assert.ok(!dbDump.includes(text)); assert.ok(!JSON.stringify(requests).includes(text)); }
  assert.ok(sent[0].text.includes(input.message));
  assert.equal((await createFeedbackStore(env.FEEDBACK_DB).get(input.submission_id)).issue_status, 'created');
});

test('store rejects unknown mutation outcomes instead of treating a missing changes count as success', async () => {
  const store = createFeedbackStore({ prepare() { return { bind() { return this; }, async run() { return { success: true }; } }; } });
  await assert.rejects(store.claim('id', 0));
  await assert.rejects(store.consume('key', 0, 5, 600000));
});

test('scheduled cleanup deletes at most 1000 expired rows per table and preserves fresh rows on replay', { skip: !sqliteAvailable && 'sqlite3 is required for this local integration test' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'todoball-feedback-cleanup-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'test.sqlite'), now = Date.now();
  execFileSync('sqlite3', [path], { input: await readFile(new URL('../services/feedback/schema.sql', import.meta.url), 'utf8') });
  execFileSync('sqlite3', [path], { input: `
    WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM rows WHERE n < 1002)
    INSERT INTO submissions SELECT 'expired-' || n, ${now - 86400000}, ${now}, 'accepted', 'created', 1 FROM rows;
    WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM rows WHERE n < 1002)
    INSERT INTO rate_limits SELECT 'expired-' || n, 1, 1, ${now} FROM rows;
    INSERT INTO submissions VALUES ('fresh', ${now}, ${now + 86400000}, 'pending', 'not_started', NULL);
    INSERT INTO rate_limits VALUES ('fresh', ${now}, 1, ${now + 86400000});
  ` });
  const db = database(path), event = { cron: '0 * * * *', scheduledTime: now, noRetry() {} };
  const counts = () => JSON.parse(execFileSync('sqlite3', ['-json', path, 'SELECT (SELECT count(*) FROM submissions) AS submissions, (SELECT count(*) FROM rate_limits) AS limits'], { encoding: 'utf8' }))[0];
  await worker.scheduled(event, { FEEDBACK_DB: db });
  assert.deepEqual(counts(), { submissions: 3, limits: 3 });
  await worker.scheduled(event, { FEEDBACK_DB: db });
  assert.deepEqual(counts(), { submissions: 1, limits: 1 });
  assert.ok(await createFeedbackStore(db).get('fresh'));
  await worker.scheduled(event, { FEEDBACK_DB: db });
  assert.deepEqual(counts(), { submissions: 1, limits: 1 });
});
