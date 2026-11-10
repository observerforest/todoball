import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('Windows checkout preserves generated notices and exact upstream license bytes', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'todoball-checkout-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const globalConfig = path.join(root, 'empty-git-config');
  await writeFile(globalConfig, '');
  const git = (...args) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: globalConfig },
  });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  const attributes = await readFile(new URL('../.gitattributes', import.meta.url), 'utf8')
    .catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  await writeFile(path.join(root, '.gitattributes'), attributes);
  const fixtures = new Map([
    ['LICENSE', 'Isolated application license fixture.\nSecond line.\n'],
    ['src/about/generated.js', '// Isolated generated notice fixture.\nexport const text = "fixture";\n'],
    ['docs/legal/privacy.zh.md', '# Isolated generated document\n\nFixture text.\n'],
    ['scripts/licenses/sources/example/revision/LICENSE', 'Isolated upstream LF fixture.\nSecond line.\n'],
    ['scripts/licenses/sources/example/revision/MIT.txt', 'Isolated upstream CRLF fixture.\r\nSecond line.\r\n'],
  ]);
  for (const [name, text] of fixtures) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  git('add', '--', '.gitattributes', ...fixtures.keys());
  // Exercise Git's real checkout conversion on every host, without a real Windows machine.
  git('config', 'core.autocrlf', 'true');
  for (const name of fixtures.keys()) await rm(path.join(root, name));
  git('checkout-index', '--all', '--force');
  const changed = [];
  for (const [name, expected] of fixtures) {
    if (await readFile(path.join(root, name), 'utf8') !== expected) changed.push(name);
  }
  assert.deepEqual(changed, [], 'Checkout must not invalidate generated notices or upstream byte digests');
});
