import test from 'node:test';
import assert from 'node:assert/strict';
import { protocolContentVersion } from '../protocol-version.mjs';

test('a bundled-rule update changes the content version without changing personal revision', () => {
  const original = protocolContentVersion('zh', 'Original built-in rule\nFixture notes', 'Fixture notes', false);
  assert.equal(protocolContentVersion('zh', 'Original built-in rule\nFixture notes', 'Fixture notes', false), original);
  assert.notEqual(protocolContentVersion('zh', 'Updated built-in rule\nFixture notes', 'Fixture notes', false), original);
});
