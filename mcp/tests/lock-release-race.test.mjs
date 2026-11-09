import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireProtocolLock, acquireTaskLock } from '../protocol-lock.mjs';

for (const [name, acquire, busy] of [
  ['tasks', acquireTaskLock, 'data_busy'],
  ['protocol', acquireProtocolLock, 'protocol_busy'],
]) {
  for (const code of ['ENOTEMPTY', 'EEXIST']) {
    test(`${name}: acquire after a competing owner releases during ${code}`, t => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-lock-race-'));
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const directory = path.join(root, name);
      const releaseOwner = acquire(directory);
      // Reproduce the owner releasing after rename failed, before the caller
      // checks whether the occupied destination still exists.
      t.mock.method(fs, 'renameSync', (source, destination) => {
        releaseOwner();
        throw Object.assign(new Error('competing lock was occupied'), { code });
      }, { times: 1 });

      const release = acquire(directory);
      try {
        assert.equal(fs.readdirSync(directory).length, 1);
        assert.throws(() => acquire(directory), { message: busy });
      } finally { release(); }
      assert.equal(fs.existsSync(directory), false);
      assert.deepEqual(fs.readdirSync(root), []);
    });
  }

  test(`${name}: unrelated rename failures remain visible and leave no candidate`, t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-lock-error-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const failure = Object.assign(new Error('injected I/O failure'), { code: 'EIO' });
    t.mock.method(fs, 'renameSync', () => { throw failure; });
    assert.throws(() => acquire(path.join(root, name)), error => error === failure);
    assert.deepEqual(fs.readdirSync(root), []);
  });

  test(`${name}: repeated contention is bounded and returns the busy result`, { timeout: 1000 }, t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todoball-lock-busy-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const rename = t.mock.method(fs, 'renameSync', () => {
      if (rename.mock.callCount() > 10) throw new Error('unbounded contention retries');
      throw Object.assign(new Error('another owner acquired and released'), { code: 'ENOTEMPTY' });
    });
    assert.throws(() => acquire(path.join(root, name)), { message: busy });
    assert.deepEqual(fs.readdirSync(root), []);
  });
}
