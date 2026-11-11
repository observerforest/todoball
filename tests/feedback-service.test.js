import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFeedback } from '../services/feedback/validation.js';
import { receiveFeedback } from '../services/feedback/service.js';
import { feedbackRequest } from '../services/feedback/http.js';
import { feedbackMail, sendFeedbackMail } from '../services/feedback/mail.js';
import { feedbackIssue } from '../services/feedback/issue.js';

const now = Date.parse('2026-11-10T12:00:00Z');
const payload = () => ({ submission_id: '00000000-0000-4000-8000-000000000001', created_at: new Date(now).toISOString(), category: 'bug', area: 'timer', message: 'Example timer does not pause.', include_environment: false, language: 'en' });
function setup() {
  const rows = new Map(), buckets = new Map(), mails = [], issues = [];
  const store = {
    async get(id) { return rows.get(id) || null; },
    async claim(id, time) { if (rows.has(id)) return false; rows.set(id, { submission_id: id, created_at: time, expires_at: time + 86400000, email_status: 'pending', issue_status: 'not_started', issue_number: null }); return true; },
    async email(id, status) { rows.get(id).email_status = status; },
    async issue(id, status, number = null) { Object.assign(rows.get(id), { issue_status: status, issue_number: number }); },
    async consume(bucket, window, maximum) { const key = `${bucket}:${window}`; const n = buckets.get(key) || 0; if (n >= maximum) return false; buckets.set(key, n + 1); return true; },
  };
  return { rows, buckets, mails, issues, options: { store, now: () => now, ip: '192.0.2.1', secret: 'test-only-rate-key-at-least-32-characters', sendMail: async item => { mails.push(item); }, createIssue: async item => { issues.push(item); return 17; } } };
}

test('classification can be omitted independently while legacy values remain valid', () => {
  for (const omitted of [[], ['category'], ['area'], ['category', 'area']]) {
    const input = payload();
    for (const key of omitted) delete input[key];
    assert.deepEqual(validateFeedback(input, now), { error: null, value: input });
  }
  for (const category of ['bug', 'suggestion']) {
    for (const area of ['capture', 'tasks', 'schedule', 'timer', 'sync', 'mcp', 'other']) {
      assert.equal(validateFeedback({ ...payload(), category, area }, now).error, null);
    }
  }
  for (const key of ['category', 'area']) {
    for (const value of [null, '', 0, false, [], {}, 'private free text']) {
      assert.equal(validateFeedback({ ...payload(), [key]: value }, now).error, 'invalid_request');
    }
  }
});

test('unclassified feedback reaches fake delivery without inventing a category or leaking raw text to issues', async () => {
  for (const [language, unclassified] of [['zh', '未分类'], ['en', 'Unclassified']]) {
    const f = setup(), input = { ...payload(), language, contact_email: 'synthetic@example.test' };
    delete input.category; delete input.area;
    assert.equal((await receiveFeedback(input, f.options)).status, 'accepted');
    assert.equal(f.mails.length, 1); assert.equal(f.issues.length, 1);
    assert.ok(f.mails[0].text.includes(`Category: ${unclassified}`));
    assert.ok(f.mails[0].text.includes(`Area: ${unclassified}`));
    assert.ok(f.mails[0].subject.includes(unclassified));
    assert.ok(f.mails[0].text.includes(input.message));
    assert.ok(f.issues[0].title.includes(unclassified));
    assert.ok(f.issues[0].body.includes(`Category: ${unclassified}`));
    assert.ok(f.issues[0].body.includes(`Area: ${unclassified}`));
    assert.ok(!JSON.stringify(f.issues).includes(input.message));
    assert.ok(!JSON.stringify(f.issues).includes(input.contact_email));
    assert.ok(!JSON.stringify(f.issues).includes('undefined'));
  }
  const legacy = payload();
  assert.ok(feedbackMail(legacy, now).subject.includes('bug / timer'));
  assert.ok(feedbackIssue(legacy, now).title.includes('bug · timer'));
});

test('feedback rejects undeclared fields, unconsented environment, oversized content and invalid dates', () => {
  assert.equal(validateFeedback(payload(), now).error, null);
  for (const extra of [{ tasks: [] }, { environment: { app_version: '0.5.0', os_name: 'macOS', os_version: '15.0' } }, { message: 'x'.repeat(4001) }, { created_at: 'yesterday' }, { contact_email: 'x@example.test\r\nBcc: other@example.test' }]) {
    assert.equal(validateFeedback({ ...payload(), ...extra }, now).error, 'invalid_request');
  }
  assert.equal(validateFeedback({ ...payload(), message: '🔵'.repeat(4000) }, now).error, null);
  assert.equal(validateFeedback({ ...payload(), created_at: new Date(now - 900001).toISOString() }, now).error, 'expired_request');
  assert.equal(validateFeedback({ ...payload(), message: '-----BEGIN PRIVATE KEY----- secret' }, now).error, 'sensitive_content');
});

test('environment accepts only explicit numeric versions and supported OS; raw values cannot become issue text', () => {
  const input = { ...payload(), include_environment: true, environment: { app_version: '0.5.0', os_name: 'Windows', os_version: '10.0.26100' } };
  assert.equal(validateFeedback(input, now).error, null);
  for (const environment of [{ ...input.environment, user: 'private' }, { ...input.environment, os_version: 'user@example.test' }, { ...input.environment, os_name: '@somebody' }]) assert.equal(validateFeedback({ ...input, environment }, now).error, 'invalid_request');
});

test('simultaneous duplicate submissions send one mail and one issue, without raw storage or issue content', async () => {
  const f = setup(), input = { ...payload(), contact_email: 'person@example.test', message: 'Private content to keep in mail only.' };
  const results = await Promise.all(Array.from({ length: 8 }, () => receiveFeedback(input, f.options)));
  assert.equal(f.mails.length, 1); assert.equal(f.issues.length, 1);
  assert.ok(results.every(result => ['accepted', 'unknown'].includes(result.status) || result.error_code === 'rate_limited'));
  assert.equal((await receiveFeedback(input, f.options)).status, 'accepted');
  const issueText = JSON.stringify(f.issues), metadata = JSON.stringify([...f.rows.values()]);
  for (const value of [input.message, input.contact_email]) { assert.ok(!issueText.includes(value)); assert.ok(!metadata.includes(value)); }
  assert.ok(JSON.stringify(f.mails).includes(input.message));
});

test('mail acceptance survives issue failure or unknown result without retrying either external operation', async () => {
  const f = setup(); let attempts = 0;
  f.options.createIssue = async () => { attempts++; throw new Error('private provider response'); };
  assert.equal((await receiveFeedback(payload(), f.options)).status, 'accepted');
  assert.equal((await receiveFeedback(payload(), f.options)).status, 'accepted');
  assert.equal(f.mails.length, 1); assert.equal(attempts, 1);
  assert.equal(f.rows.values().next().value.issue_status, 'unknown');
});

test('unknown mail results never produce a second mail or a misleading success response', async () => {
  const f = setup(); let attempts = 0;
  f.options.sendMail = async () => { attempts++; throw new Error(payload().message); };
  for (let i = 0; i < 2; i++) assert.deepEqual(await receiveFeedback(payload(), f.options), { submission_id: payload().submission_id, status: 'unknown', error_code: 'delivery_unknown' });
  assert.equal(attempts, 1); assert.equal(f.issues.length, 0);
});

test('expired metadata awaiting physical cleanup cannot report acceptance or permit redelivery', async () => {
  for (const status of ['accepted', 'pending', 'unknown']) {
    const f = setup(), input = payload();
    await f.options.store.claim(input.submission_id, now - 86400000);
    f.rows.get(input.submission_id).email_status = status;
    // The client supplies a fresh timestamp with the same reference; an expired row is not a new submission.
    const result = await receiveFeedback({ ...input, created_at: new Date(now).toISOString() }, f.options);
    assert.deepEqual(result, { submission_id: input.submission_id, status: 'rejected', error_code: 'expired_request' });
    assert.equal(f.mails.length, 0); assert.equal(f.issues.length, 0); assert.equal(f.buckets.size, 0);
    assert.equal(f.rows.get(input.submission_id).email_status, status);
  }
});

test('an expired row discovered after losing the atomic claim is also rejected without sending', async () => {
  const f = setup(), input = payload(); let reads = 0;
  f.options.store.get = async () => ++reads === 1 ? null : { email_status: 'accepted', expires_at: now - 1 };
  f.options.store.claim = async () => false;
  assert.deepEqual(await receiveFeedback(input, f.options), { submission_id: input.submission_id, status: 'rejected', error_code: 'expired_request' });
  assert.equal(f.mails.length, 0); assert.equal(f.issues.length, 0);
});

test('failure persisting accepted mail stops issue creation but does not ask the user to resend', async () => {
  const f = setup(); f.options.store.email = async () => { throw new Error('db unavailable'); };
  assert.equal((await receiveFeedback(payload(), f.options)).status, 'accepted');
  assert.equal(f.mails.length, 1); assert.equal(f.issues.length, 0);
  assert.equal((await receiveFeedback(payload(), f.options)).status, 'unknown');
  assert.equal(f.mails.length, 1);
});

test('IP and global quotas fail closed and use no raw address as a stored bucket', async () => {
  const f = setup();
  for (let i = 1; i <= 6; i++) {
    const result = await receiveFeedback({ ...payload(), submission_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }, f.options);
    assert.equal(result.status, i <= 5 ? 'accepted' : 'rejected');
    if (i === 6) assert.equal(result.error_code, 'rate_limited');
  }
  assert.ok(!JSON.stringify([...f.buckets.keys()]).includes('192.0.2.1'));
  const g = setup(); g.options.store.consume = async (bucket) => !bucket.startsWith('global:');
  assert.equal((await receiveFeedback(payload(), g.options)).error_code, 'rate_limited'); assert.equal(g.mails.length, 0);
});

test('HTTP accepts only bounded JSON POST to fixed path and a disabled service never processes input', async () => {
  let count = 0;
  const accept = async input => { count++; return { submission_id: input.submission_id, status: 'accepted', error_code: null }; };
  const request = value => new Request('https://todoball.com/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  assert.equal((await feedbackRequest(request(payload()), false, accept)).status, 503); assert.equal(count, 0);
  assert.equal((await feedbackRequest(request(payload()), true, accept)).status, 200); assert.equal(count, 1);
  assert.equal((await feedbackRequest(request({ ...payload(), message: 'x'.repeat(21000) }), true, accept)).status, 400);
  assert.equal((await feedbackRequest(new Request('https://todoball.com/api/other'), true, accept)).status, 404);
  const failure = await feedbackRequest(request(payload()), true, async () => { throw new Error('sensitive'); });
  assert.ok(!(await failure.text()).includes('sensitive'));
});

test('chunked HTTP bodies are bounded by bytes without trusting Content-Length', async () => {
  let calls = 0, cancelled = false;
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(11000)); controller.enqueue(new Uint8Array(11000)); }, cancel() { cancelled = true; } });
  const response = await feedbackRequest(new Request('https://todoball.com/api/feedback', { method: 'POST', duplex: 'half', headers: { 'Content-Type': 'application/json', 'Content-Length': '1' }, body }), true, async () => { calls++; });
  assert.equal(response.status, 400); assert.equal(calls, 0); assert.equal(cancelled, true);
});

test('unknown claim or quota persistence prevents every external send', async () => {
  for (const operation of ['claim', 'consume']) {
    const f = setup(); f.options.store[operation] = async () => { throw new Error('unknown database result'); };
    const value = await receiveFeedback(payload(), f.options);
    assert.equal(value.error_code, 'unavailable'); assert.equal(f.mails.length, 0); assert.equal(f.issues.length, 0);
  }
});

test('mail uses fixed headers, text-only content and requires a provider acceptance receipt', async () => {
  const input = { ...payload(), contact_email: 'person@example.test', message: '<img src="https://example.test/pixel"> @somebody' };
  const mail = feedbackMail(input, now);
  assert.equal(mail.to, 'lyra.opensource@tideprobe.com'); assert.equal(mail.from, 'feedback@todoball.com');
  assert.ok(mail.text.includes(input.message)); assert.ok(!('html' in mail)); assert.ok(!('replyTo' in mail));
  await sendFeedbackMail({ send: async value => { assert.deepEqual(value, mail); return { messageId: 'receipt' }; } }, mail);
  await assert.rejects(sendFeedbackMail({ send: async () => ({}) }, mail));
  const issue = feedbackIssue(input, now);
  assert.ok(!JSON.stringify(issue).includes(input.message)); assert.ok(!JSON.stringify(issue).includes(input.contact_email));
  assert.ok(issue.body.includes('2027-11-10'));
});
