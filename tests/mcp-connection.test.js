import test from 'node:test';
import assert from 'node:assert/strict';
import { createMcpConnection } from '../src/protocol/connection.js';

const complete = { available: true, executablePath: '/Applications/Float Todo.app/Contents/Resources/mcp/bin/darwin-arm64/float-todo-mcp', dataDirectory: '/example/Float Todo' };

test('browser preview never probes native paths or presents a usable installed configuration', async () => {
  const connection = createMcpConnection({ preview: true, invoke: () => { throw new Error('must not call'); } });
  assert.equal(await connection.load(), true);
  assert.deepEqual(connection.snapshot(), { status: 'preview', context: { preview: true } });
});

test('native readiness requires verified available resources and all absolute paths, and can recover', async () => {
  let info = { ...complete, available: false };
  const connection = createMcpConnection({ preview: false, invoke: async command => {
    assert.equal(command, 'mcp_connection_info'); return info;
  } });
  for (const invalid of [info, { ...complete, executablePath: null }, { ...complete, executablePath: './float-todo-mcp' }, { available: true, nodePath: '/old/node', serverPath: '/old/server.mjs', dataDirectory: complete.dataDirectory }, { ...complete, dataDirectory: null }]) {
    info = invalid;
    assert.equal(await connection.load(), false);
    assert.deepEqual(connection.snapshot(), { status: 'unavailable', context: {} });
  }
  info = complete;
  assert.equal(await connection.load(), true);
  assert.equal(connection.snapshot().status, 'ready');
  assert.equal(connection.snapshot().context.dataDirectory, complete.dataDirectory);
});

test('a failed or stale path probe cannot leave an obsolete configuration ready', async () => {
  const pending = [];
  const connection = createMcpConnection({ preview: false, invoke: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) });
  const first = connection.load(), second = connection.load();
  pending[1].reject(new Error('missing files'));
  await second;
  pending[0].resolve(complete);
  await first;
  assert.deepEqual(connection.snapshot(), { status: 'unavailable', context: {} });
});
