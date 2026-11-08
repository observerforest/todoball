import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpTargets } from '../scripts/mcp/targets.mjs';

test('cross-builds select native executables and a universal Mac includes both architectures', () => {
  assert.deepEqual(mcpTargets('universal-apple-darwin', 'win32', 'x64').map(target => target.key), ['darwin-arm64', 'darwin-x64']);
  assert.deepEqual(mcpTargets('aarch64-apple-darwin', 'darwin', 'x64').map(target => target.key), ['darwin-arm64']);
  assert.deepEqual(mcpTargets('x86_64-pc-windows-msvc', 'darwin', 'arm64').map(target => target.key), ['win-x64']);
  assert.deepEqual(mcpTargets(undefined, 'win32', 'arm64').map(target => target.key), ['win-arm64']);
  assert.equal(mcpTargets('x86_64-pc-windows-msvc')[0].executable, 'float-todo-mcp.exe');
  assert.equal(mcpTargets('aarch64-apple-darwin')[0].executable, 'float-todo-mcp');
  assert.throws(() => mcpTargets('unknown-target'));
  assert.throws(() => mcpTargets(undefined, 'linux', 'x64'));
});
