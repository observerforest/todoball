import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildMatrix } from '../scripts/ci/build-matrix.mjs';

test('manual selections contain only the selected runners, while defaults and releases contain both', () => {
  assert.deepEqual(buildMatrix().include.map(row => row.platform), ['macos-latest', 'windows-latest']);
  for (const platform of ['windows', 'macos']) {
    const selected = buildMatrix(platform).include;
    assert.equal(selected.length, 1);
    assert.equal(selected[0].platform, `${platform}-latest`);
    assert.equal(selected[0].releasePlatform, platform);
    assert.deepEqual(buildMatrix(platform, true), buildMatrix('both'));
  }
  assert.deepEqual(buildMatrix('both', true), buildMatrix());
  assert.throws(() => buildMatrix('linux'));
  assert.throws(() => buildMatrix('both', 'false'));
});

test('matrix output retains original package targets and cannot be mutated by a caller', () => {
  const first = buildMatrix();
  assert.deepEqual(first.include.map(row => row.mcpTarget), ['universal-apple-darwin', 'x86_64-pc-windows-msvc']);
  assert.equal(first.include[0].bundleDirectory, 'src-tauri/target/universal-apple-darwin/release/bundle');
  assert.equal(first.include[1].args, '--bundles nsis');
  first.include[0].platform = 'invalid';
  assert.equal(buildMatrix().include[0].platform, 'macos-latest');
});

test('CI output is valid one-line JSON and release mode ignores a single-platform request', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'todoball-matrix-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const output = path.join(directory, 'output');
  const command = fileURLToPath(new URL('../scripts/ci/build-matrix.mjs', import.meta.url));
  for (const signed of ['false', 'true']) {
    await fs.writeFile(output, '');
    const result = spawnSync(process.execPath, [command, 'windows', signed], { env: { ...process.env, GITHUB_OUTPUT: output }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const text = await fs.readFile(output, 'utf8');
    assert.equal(text.split('\n').length, 2);
    assert.deepEqual(JSON.parse(text.slice('matrix='.length)), buildMatrix('windows', signed === 'true'));
  }
});
