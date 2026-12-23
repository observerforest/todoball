import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { appVersion } from '../src/about/generated.js';
import { publisher } from '../src/about/profile.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const json = async path => JSON.parse(await read(path));

test('About and the desktop installer carry the attribution shipped in NOTICE', async () => {
  const notice = (await read('NOTICE')).trim().split(/\r?\n/)[1];
  assert.equal(notice, 'Copyright 2026 ' + publisher.name);
  assert.equal((await json('src-tauri/tauri.conf.json')).bundle.copyright, notice);
  assert.equal(publisher.copyright, notice);
});
