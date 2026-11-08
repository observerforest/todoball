import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeTargets } from '../scripts/mcp/targets.mjs';

test('cross-builds select target runtimes and a universal Mac includes both architectures', () => {
  assert.deepEqual(runtimeTargets('universal-apple-darwin', 'win32', 'x64'), ['darwin-arm64', 'darwin-x64']);
  assert.deepEqual(runtimeTargets('aarch64-apple-darwin', 'darwin', 'x64'), ['darwin-arm64']);
  assert.deepEqual(runtimeTargets('x86_64-pc-windows-msvc', 'darwin', 'arm64'), ['win-x64']);
  assert.deepEqual(runtimeTargets(undefined, 'win32', 'arm64'), ['win-arm64']);
  assert.throws(() => runtimeTargets('unknown-target'));
  assert.throws(() => runtimeTargets(undefined, 'linux', 'x64'));
});
