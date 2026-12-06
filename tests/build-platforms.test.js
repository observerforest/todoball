import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildMatrix } from '../scripts/ci/build-matrix.mjs';

test('builds contain exactly the selected runners and default to both', () => {
  assert.deepEqual(buildMatrix().include.map(row => row.platform), ['macos-latest', 'windows-latest']);
  for (const platform of ['windows', 'macos']) {
    const selected = buildMatrix(platform).include;
    assert.equal(selected.length, 1);
    assert.equal(selected[0].platform, `${platform}-latest`);
    assert.equal(selected[0].releasePlatform, platform);
  }
  assert.deepEqual(buildMatrix('both'), buildMatrix());
  assert.throws(() => buildMatrix('linux'));
});

test('matrix output retains original package targets and cannot be mutated by a caller', () => {
  const first = buildMatrix();
  assert.deepEqual(first.include.map(row => row.mcpTarget), ['universal-apple-darwin', 'x86_64-pc-windows-msvc']);
  assert.equal(first.include[0].bundleDirectory, 'src-tauri/target/universal-apple-darwin/release/bundle');
  assert.equal(first.include[1].args, '--bundles nsis');
  first.include[0].platform = 'invalid';
  assert.equal(buildMatrix().include[0].platform, 'macos-latest');
});

test('CI emits the selected build matrix as one line and rejects unknown selections', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'todoball-matrix-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const output = path.join(directory, 'output');
  const command = fileURLToPath(new URL('../scripts/ci/build-matrix.mjs', import.meta.url));
  for (const selection of ['both', 'macos', 'windows']) {
    await fs.writeFile(output, '');
    const result = spawnSync(process.execPath, [command, selection], { env: { ...process.env, GITHUB_OUTPUT: output }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const text = await fs.readFile(output, 'utf8');
    assert.equal(text.split('\n').length, 2);
    assert.deepEqual(JSON.parse(text.slice('matrix='.length)), buildMatrix(selection));
  }
  await fs.writeFile(output, '');
  const invalid = spawnSync(process.execPath, [command, 'unknown'], { env: { ...process.env, GITHUB_OUTPUT: output }, encoding: 'utf8' });
  assert.notEqual(invalid.status, 0);
  assert.equal(await fs.readFile(output, 'utf8'), '');
});
