import test from 'node:test';
import assert from 'node:assert/strict';
import { feedbackDeletionDate } from '../services/feedback/retention.js';

test('retention uses calendar months, clamps month ends and caps unresolved records at twelve months', () => {
  assert.equal(feedbackDeletionDate('2026-08-31T10:00:00Z', '2026-08-31T10:00:00Z'), '2027-02-28T10:00:00.000Z');
  assert.equal(feedbackDeletionDate('2024-02-29T10:00:00Z', null), '2025-02-28T10:00:00.000Z');
  assert.equal(feedbackDeletionDate('2026-01-10T10:00:00Z', '2026-12-10T10:00:00Z'), '2027-01-10T10:00:00.000Z');
});

test('first resolution is retained by caller; invalid or earlier-than-receipt dates fail rather than extend retention', () => {
  const received = '2026-01-10T10:00:00Z', firstResolved = '2026-02-10T10:00:00Z';
  assert.equal(feedbackDeletionDate(received, firstResolved), '2026-08-10T10:00:00.000Z');
  assert.throws(() => feedbackDeletionDate('bad', null));
  assert.throws(() => feedbackDeletionDate(received, '2025-01-01T00:00:00Z'));
});
