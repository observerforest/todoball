import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { prepareBundle } from '../scripts/prepare-bundle.mjs';

async function recordCommands(options = {}) {
  const calls = [];
  const result = await prepareBundle({ root: '/isolated-project', env: {}, platform: 'darwin', arch: 'arm64',
    ...options, commandRunner: async (command, args, settings) => { calls.push({ command, args, settings }); return ''; } });
  return { calls, result };
}

test('bundle preparation orders legal assets, native MCP, target cache preparation and desktop notices', async () => {
  const { calls } = await recordCommands();
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0].args, [path.join('/isolated-project', 'scripts/legal/prepare.mjs')]);
  assert.deepEqual(calls[1].args, [path.join('/isolated-project', 'scripts/mcp/prepare.mjs'), '--target', 'aarch64-apple-darwin']);
  assert.equal(calls[2].command, 'cargo');
  assert.deepEqual(calls[2].args, ['fetch', '--locked', '--manifest-path', path.join('/isolated-project', 'src-tauri/Cargo.toml'),
    '--target', 'aarch64-apple-darwin']);
  assert.deepEqual(calls[3].args, [path.join('/isolated-project', 'scripts/licenses/prepare.mjs'), '--target', 'aarch64-apple-darwin']);
  assert.ok(calls.every(call => call.settings.cwd === '/isolated-project'));
});

test('universal Mac hook prepares both architectures and forwards the same release target to MCP and notices', async () => {
  const { calls, result } = await recordCommands({ env: { TAURI_ENV_TARGET_TRIPLE: 'universal-apple-darwin' } });
  assert.equal(result.target, 'universal-apple-darwin');
  assert.deepEqual(calls.filter(call => call.command === 'cargo').map(call => call.args.at(-1)),
    ['aarch64-apple-darwin', 'x86_64-apple-darwin']);
  assert.equal(calls[1].args.at(-1), 'universal-apple-darwin');
  assert.equal(calls.at(-1).args.at(-1), 'universal-apple-darwin');
});

test('explicit and Tauri cross targets override the host and unsupported platforms fail before side effects', async () => {
  assert.equal((await recordCommands({ env: { TAURI_ENV_TARGET_TRIPLE: 'x86_64-pc-windows-msvc' } })).result.target, 'x86_64-pc-windows-msvc');
  assert.equal((await recordCommands({ target: 'x86_64-apple-darwin', env: { TAURI_ENV_TARGET_TRIPLE: 'x86_64-pc-windows-msvc' } })).result.target,
    'x86_64-apple-darwin');
  let called = false;
  await assert.rejects(prepareBundle({ root: '/isolated-project', env: {}, platform: 'linux', arch: 'x64',
    commandRunner: async () => { called = true; } }), /Unsupported/);
  assert.equal(called, false);
});

test('a failed prerequisite prevents subsequent preparation commands', async () => {
  const calls = [];
  await assert.rejects(prepareBundle({ root: '/isolated-project', env: {}, platform: 'win32', arch: 'x64',
    commandRunner: async (command, args) => {
      calls.push(command);
      if (args[0] === 'fetch') throw new Error('Synthetic fetch failure');
    } }), /Synthetic fetch failure/);
  assert.equal(calls.length, 3);
});
