import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeedbackSession } from '../src/feedback/session.js';
import { draftProblem, environmentIsValid } from '../src/feedback/validation.js';

const id = '12345678-1234-4123-8123-123456789abc';
const now = () => new Date('2026-11-10T12:00:00.000Z');
const env = { app_version: '0.5.0', os_name: 'macOS', os_version: '15.1' };
function setup(overrides = {}) {
  const sent = []; let reads = 0;
  const session = createFeedbackSession({ now, id: () => id, transport: {
    environment: async () => { reads++; return env; },
    submit: async payload => { sent.push(payload); return { submission_id: id, status: 'accepted', error_code: null }; },
    ...overrides,
  } });
  return { session, sent, reads: () => reads };
}

test('opening feedback is private: no storage or environment read, opt-in starts false each time', async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('No storage access'); } });
  try {
    const { session, reads, sent } = setup(); session.open();
    assert.equal(reads(), 0); assert.equal(session.read().includeEnvironment, false);
    session.edit({ message: 'A harmless example', contactEmail: 'tester@example.invalid' });
    await session.setEnvironment(true); assert.equal(reads(), 1);
    assert.deepEqual(session.read().environment, env);
    session.close(); session.open();
    assert.equal(session.read().includeEnvironment, false);
    assert.equal(session.read().draft.message, ''); assert.equal(session.read().draft.contactEmail, '');
    assert.equal(sent.length, 0);
  } finally { if (old) Object.defineProperty(globalThis, 'localStorage', old); else delete globalThis.localStorage; }
});

test('unchecking or closing while environment reads prevents stale consent and stale values', async () => {
  let finish;
  const { session } = setup({ environment: () => new Promise(resolve => { finish = resolve; }) });
  session.open(); const pending = session.setEnvironment(true); await session.setEnvironment(false);
  finish(env); await pending;
  assert.equal(session.read().includeEnvironment, false); assert.equal(session.read().environment, null);
  const pendingAgain = session.setEnvironment(true); session.close(); session.open();
  finish(env); await pendingAgain; assert.equal(session.read().environment, null);
});

test('only explicit submission sends a minimal allowlisted payload, without environment by default', async () => {
  const { session, sent } = setup(); session.open();
  session.edit({ message: '  A harmless example  ', category: 'suggestion', area: 'capture', tasks: ['never accepted'] });
  assert.equal(sent.length, 0); await session.submit('en');
  assert.deepEqual(sent, [{ submission_id: id, created_at: now().toISOString(), message: 'A harmless example', include_environment: false, language: 'en' }]);
  assert.equal(session.read().phase, 'accepted'); await session.submit('en'); assert.equal(sent.length, 1);
});

test('new feedback never assigns a hidden default classification, including after reopening', async () => {
  const { session, sent } = setup();
  for (const language of ['zh', 'en']) {
    session.open();
    assert.deepEqual(Object.keys(session.read().draft).sort(), ['contactEmail', 'message']);
    session.edit({ message: 'A synthetic idea without a chosen category.' });
    await session.submit(language);
    assert.equal(session.read().phase, 'accepted');
    assert.equal(Object.hasOwn(sent.at(-1), 'category'), false);
    assert.equal(Object.hasOwn(sent.at(-1), 'area'), false);
    session.close();
  }
});

test('opt-in sends exactly the displayed three environment fields and can be revoked before submission', async () => {
  const { session, sent } = setup(); session.open(); session.edit({ message: 'Example', contactEmail: 'person@example.invalid' });
  await session.setEnvironment(true); await session.submit('zh');
  assert.deepEqual(sent[0].environment, env); assert.equal(sent[0].include_environment, true);
  assert.equal(sent[0].contact_email, 'person@example.invalid');
  const next = setup(); next.session.open(); next.session.edit({ message: 'Example' });
  await next.session.setEnvironment(true); await next.session.setEnvironment(false); await next.session.submit('zh');
  assert.ok(!('environment' in next.sent[0]));
});

test('invalid, unavailable environment and obvious credentials never leave the form', async () => {
  const { session, sent } = setup({ environment: async () => { throw Error('private raw failure'); } });
  session.open(); await session.submit('zh'); assert.equal(sent.length, 0);
  session.edit({ message: '-----BEGIN PRIVATE KEY-----\nfake test fixture\n-----END PRIVATE KEY-----' });
  await session.submit('zh'); assert.equal(session.read().error, 'sensitive_content');
  session.edit({ message: 'Example' }); await session.setEnvironment(true); await session.submit('zh');
  assert.equal(session.read().error, 'environment_unavailable'); assert.equal(sent.length, 0);
  await session.setEnvironment(false); await session.submit('zh'); assert.equal(sent.length, 1);
});

test('double submission has one request; closing cannot discard an in-flight reference', async () => {
  let finish; let calls = 0;
  const { session } = setup({ submit: () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  session.open(); session.edit({ message: 'Example' }); const pending = session.submit('zh');
  await session.submit('zh'); assert.equal(calls, 1); assert.equal(session.close(), false);
  finish({ submission_id: id, status: 'accepted', error_code: null }); await pending;
  assert.equal(session.read().phase, 'accepted'); assert.equal(session.close(), true);
});

test('unknown delivery never retries or invents success and keeps a reference for support', async () => {
  for (const response of [new Error('private network content'), { submission_id: 'wrong', status: 'accepted', error_code: null }, { submission_id: id, status: 'accepted', error_code: 'unexpected' }]) {
    let calls = 0;
    const { session } = setup({ submit: async () => { calls++; if (response instanceof Error) throw response; return response; } });
    session.open(); session.edit({ message: 'Example' }); await session.submit('zh');
    assert.equal(session.read().phase, 'unknown'); assert.equal(session.read().reference, id);
    await session.submit('zh'); session.edit({ message: 'Do not resend' });
    assert.equal(calls, 1); assert.equal(session.read().draft.message, 'Example');
    assert.equal(session.read().error, 'delivery_unknown');
  }
});

test('explicit rejection retains a draft and can be corrected without exposing arbitrary server errors', async () => {
  const { session } = setup({ submit: async () => ({ submission_id: id, status: 'rejected', error_code: 'rate_limited' }) });
  session.open(); session.edit({ message: 'Example' }); await session.submit('zh');
  assert.equal(session.read().phase, 'editing'); assert.equal(session.read().error, 'rate_limited');
  assert.equal(session.read().draft.message, 'Example');
});

test('validation covers Unicode length, email controls and strict environment data', () => {
  const base = { message: '🌱'.repeat(4000), contactEmail: '' };
  assert.equal(draftProblem(base), null);
  assert.equal(draftProblem({ ...base, message: base.message + 'a' }), 'too_long');
  assert.equal(draftProblem({ ...base, contactEmail: 'a@example.invalid\r\nBcc: hidden@example.invalid' }), 'invalid_email');
  assert.equal(environmentIsValid(env), true);
  assert.equal(environmentIsValid({ ...env, user: 'do not include' }), false);
  assert.equal(environmentIsValid({ ...env, os_version: '/Users/private' }), false);
});
