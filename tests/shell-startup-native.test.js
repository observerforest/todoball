import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));

function functionSource(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing native function: ${signature}`);
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `missing native function boundary: ${signature}`);
  return source.slice(start, end + 2);
}

test('real Mac shell_ready preserves its target when native setters apply later', { skip: process.platform !== 'darwin' }, async t => {
  const compiler = spawnSync('rustc', ['--version'], { encoding: 'utf8' });
  if (compiler.error?.code === 'ENOENT') { t.skip('rustc is required for the native startup regression'); return; }
  assert.equal(compiler.status, 0, compiler.stderr || compiler.error?.message);
  const directory = await mkdtemp(path.join(tmpdir(), 'todoball-shell-startup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = await readFile(path.join(root, 'src-tauri/src/shell.rs'), 'utf8');
  const watch = await readFile(path.join(root, 'src-tauri/src/shell/work_area_watch.rs'), 'utf8');
  const fixture = await readFile(new URL('./helpers/shell-startup-native.rs', import.meta.url), 'utf8');
  const modules = ['work_area', ...(source.includes('mod startup;') ? ['startup'] : [])]
    .map(name => `#[path = ${JSON.stringify(path.join(root, `src-tauri/src/shell/${name}.rs`))}] mod ${name};`).join('\n');
  // Compile the real command and constraint function, not a restatement of their algorithm.
  const native = `${fixture}\n${modules}\nmod work_area_watch {
    use super::*;
    use super::work_area::Rect;
    pub fn start(_: &AppHandle) {}
    ${functionSource(watch, 'pub fn constrain(')}
  }\n${functionSource(source, 'pub fn shell_ready(')}\n`;
  const input = path.join(directory, 'startup.rs'), binary = path.join(directory, 'startup-tests');
  await writeFile(input, native);
  const build = spawnSync('rustc', ['--edition=2021', '--test', input, '-o', binary], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(build.status, 0, build.stdout + build.stderr || build.error?.message);
  const result = spawnSync(binary, ['--nocapture'], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0, result.stdout + result.stderr || result.error?.message);
});
