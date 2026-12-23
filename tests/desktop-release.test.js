import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { appVersion } from '../src/about/generated.js';
import { publisher } from '../src/about/profile.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const json = async path => JSON.parse(await read(path));

test('desktop package, native installer helper, locks and About share the release version', async () => {
  const app = await json('package.json');
  const lock = await json('package-lock.json');
  const tauri = await json('src-tauri/tauri.conf.json');
  assert.deepEqual([appVersion, tauri.version, lock.version, lock.packages[''].version], Array(4).fill(app.version));
  for (const [directory, name] of [['src-tauri', 'todoball'], ['mcp/native', 'todoball-mcp']]) {
    const manifest = await read(directory + '/Cargo.toml');
    const cargoLock = await read(directory + '/Cargo.lock');
    const local = cargoLock.split('[[package]]').filter(item => item.trim().startsWith('name = "' + name + '"'));
    assert.equal(local.length, 1, directory);
    for (const text of [manifest.split('[package]')[1].split('[')[0], local[0]]) {
      assert.equal(text.match(/^version = "([^"]+)"/m)?.[1], app.version, directory);
    }
  }
});

test('About and the desktop installer carry the attribution shipped in NOTICE', async () => {
  const notice = (await read('NOTICE')).trim().split(/\r?\n/)[1];
  assert.equal(notice, 'Copyright 2026 ' + publisher.name);
  assert.equal((await json('src-tauri/tauri.conf.json')).bundle.copyright, notice);
  assert.equal(publisher.copyright, notice);
});
