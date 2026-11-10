import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { noticeTargets, readCargoGraphs, collectResolvedPackages } from '../scripts/licenses/cargo-graph.mjs';
import { readNoticeText, readPackageNotices } from '../scripts/licenses/license-files.mjs';
import { readSnapshotManifest, readSnapshotNotices } from '../scripts/licenses/snapshots.mjs';
import { writeDependencyNotices } from '../scripts/licenses/dependency-notices.mjs';
import { prepareLicenseResources } from '../scripts/licenses/prepare.mjs';

const terms = 'Permission is hereby granted to use this isolated test fixture.\n';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'todoball-license-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dependency = path.join(root, 'dependency');
  await fs.mkdir(dependency);
  await fs.writeFile(path.join(root, 'LICENSE'), 'Isolated project license fixture.\n');
  await fs.writeFile(path.join(dependency, 'LICENSE'), terms);
  const item = { id: 'registry+fixture#example@1.2.3', name: 'example', version: '1.2.3',
    source: 'registry+https://github.com/rust-lang/crates.io-index', manifest_path: path.join(dependency, 'Cargo.toml'),
    repository: 'https://example.com/project', license: 'MIT', license_file: null };
  const metadata = { packages: [{ id: 'root', name: 'todoball', source: null }, item],
    resolve: { root: 'root', nodes: [{ id: 'root' }, { id: item.id }] } };
  const graphs = [{ component: 'src-tauri', target: 'aarch64-apple-darwin', metadata }];
  const snapshots = path.join(root, 'scripts/licenses');
  await fs.mkdir(snapshots, { recursive: true });
  await fs.writeFile(path.join(snapshots, 'sources.json'), '[]');
  return { root, dependency, item, metadata, graphs, snapshots };
}

test('supported notice targets cover both Macs and Windows x64 only', () => {
  assert.deepEqual(noticeTargets(), ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc']);
  assert.deepEqual(noticeTargets('universal-apple-darwin'), noticeTargets().slice(0, 2));
  assert.throws(() => noticeTargets('aarch64-pc-windows-msvc'), /Unsupported/);
});

test('metadata collection resolves both components offline and locked without invoking a build', async () => {
  const calls = [];
  const graphs = await readCargoGraphs('/isolated-project', noticeTargets(), async (command, args) => {
    calls.push({ command, args }); return '{}';
  });
  assert.equal(graphs.length, 6);
  assert.ok(calls.every(call => call.command === 'cargo' && call.args[0] === 'metadata'
    && call.args.includes('--offline') && call.args.includes('--locked')));
  assert.deepEqual([...new Set(graphs.map(graph => graph.component))], ['src-tauri', 'mcp/native']);
});

test('resolved graphs deduplicate packages and reject malformed, incomplete or local unknown dependencies', async t => {
  const { graphs, metadata, item } = await fixture(t);
  const combined = [...graphs, { ...graphs[0], component: 'mcp/native', target: 'x86_64-pc-windows-msvc' }];
  const result = collectResolvedPackages(combined);
  assert.equal(result.length, 1);
  assert.equal(result[0].coverage.size, 2);
  assert.throws(() => collectResolvedPackages([]), /Missing/);
  assert.throws(() => collectResolvedPackages([{ ...graphs[0], metadata: { ...metadata, resolve: null } }]), /Malformed/);
  metadata.resolve.nodes.push({ id: 'not-present' });
  assert.throws(() => collectResolvedPackages(graphs), /missing metadata/);
  metadata.resolve.nodes.pop();
  item.source = null;
  assert.throws(() => collectResolvedPackages(graphs), /unsupported/);
});

test('notice reading rejects traversal, absolute paths, symlinks, empty files and malformed UTF-8', async t => {
  const { root, dependency } = await fixture(t);
  await fs.writeFile(path.join(root, 'outside.txt'), 'private fixture');
  for (const unsafe of ['../outside.txt', '/outside.txt', 'C:\\outside.txt', 'nested/../../outside.txt']) {
    await assert.rejects(readNoticeText(dependency, unsafe), /Invalid notice path/);
  }
  await fs.symlink(path.join(root, 'outside.txt'), path.join(dependency, 'NOTICE'));
  await assert.rejects(readPackageNotices(dependency), /Unsafe notice/);
  await fs.rm(path.join(dependency, 'NOTICE'));
  await fs.writeFile(path.join(dependency, 'LICENSE'), Buffer.from([0xc3, 0x28]));
  await assert.rejects(readPackageNotices(dependency), /Invalid UTF-8/);
  await fs.writeFile(path.join(dependency, 'LICENSE'), ' \n');
  await assert.rejects(readPackageNotices(dependency), /Invalid notice text/);
});

test('dependency notices are deterministic and include source versions without host paths', async t => {
  const { root, graphs, snapshots } = await fixture(t);
  assert.equal(await writeDependencyNotices(graphs, root, snapshots), 1);
  const first = await fs.readFile(path.join(root, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  await writeDependencyNotices(graphs, root, snapshots);
  assert.equal(first, await fs.readFile(path.join(root, 'THIRD-PARTY-NOTICES.txt'), 'utf8'));
  assert.match(first, /https:\/\/crates.io\/crates\/example\/1.2.3/);
  assert.match(first, /License declaration: MIT/);
  assert.ok(!first.includes(root));
});

test('copyright-only packages fail closed instead of producing incomplete output', async t => {
  const { root, dependency, graphs, snapshots } = await fixture(t);
  await fs.rename(path.join(dependency, 'LICENSE'), path.join(dependency, 'COPYRIGHT'));
  await assert.rejects(writeDependencyNotices(graphs, root, snapshots), /Incomplete third-party notice collection.*\nexample 1.2.3/s);
  await assert.rejects(fs.access(path.join(root, 'THIRD-PARTY-NOTICES.txt')), { code: 'ENOENT' });
});

test('snapshots bind license texts to the exact upstream revision and checksum', async t => {
  const { dependency, snapshots, item } = await fixture(t);
  const revision = 'a'.repeat(40);
  await fs.writeFile(path.join(dependency, '.cargo_vcs_info.json'), JSON.stringify({ git: { sha1: revision }, path_in_vcs: 'crate' }));
  await fs.writeFile(path.join(snapshots, 'LICENSE'), terms);
  const source = { name: item.name, version: item.version, repository: item.repository, license: item.license,
    revision, packagePath: 'crate', files: [{ path: 'LICENSE', local: 'LICENSE',
      url: `https://example.com/project/${revision}/LICENSE`, sha256: createHash('sha256').update(terms).digest('hex') }] };
  assert.equal((await readSnapshotNotices(item, snapshots, [source]))[0].text, terms);
  await assert.rejects(readSnapshotNotices(item, snapshots, [{ ...source, revision: 'b'.repeat(40) }]), /does not match/);
  await fs.writeFile(path.join(snapshots, 'LICENSE'), `\uFEFF${terms}`);
  await assert.rejects(readSnapshotNotices(item, snapshots, [source]), /checksum mismatch/);
  await fs.writeFile(path.join(snapshots, 'LICENSE'), 'changed text');
  await assert.rejects(readSnapshotNotices(item, snapshots, [source]), /checksum mismatch/);
});

test('checked-in notice snapshots have unique package versions and intact byte digests', async () => {
  const snapshotRoot = fileURLToPath(new URL('../scripts/licenses/', import.meta.url));
  const sources = await readSnapshotManifest(snapshotRoot);
  assert.ok(sources.length > 0);
  assert.equal(new Set(sources.map(source => `${source.name}@${source.version}`)).size, sources.length);
  for (const source of sources) {
    assert.match(source.revision, /^[a-f0-9]{40}$/);
    assert.ok(source.files.some(file => file.url.startsWith(`${source.repository.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/${source.revision}/`)));
    for (const file of source.files) {
      const text = await readNoticeText(snapshotRoot, file.local);
      assert.equal(createHash('sha256').update(text).digest('hex'), file.sha256, `${source.name}: ${file.path}`);
    }
  }
});

test('Mac updater OSAKit dependency includes its exact upstream statement and all declared license texts', async t => {
  const { root, dependency, item, graphs } = await fixture(t);
  Object.assign(item, { name: 'objc2-osa-kit', version: '0.3.2',
    repository: 'https://github.com/madsmtm/objc2', license: 'Zlib OR Apache-2.0 OR MIT' });
  await fs.rm(path.join(dependency, 'LICENSE'));
  await fs.writeFile(path.join(dependency, '.cargo_vcs_info.json'), JSON.stringify({
    git: { sha1: '7b1abfd750a2cacaea71d6a56ecfb83cb7de560b' },
    path_in_vcs: 'framework-crates/objc2-osa-kit',
  }));
  const snapshots = fileURLToPath(new URL('../scripts/licenses/', import.meta.url));
  assert.equal(await writeDependencyNotices(graphs, root, snapshots), 1);
  const text = await fs.readFile(path.join(root, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  assert.match(text, /objc2-osa-kit 0\.3\.2/);
  for (const name of ['LICENSE.md', 'MIT standard license text', 'Apache-2.0 standard license text', 'Zlib standard license text']) {
    assert.ok(text.includes(name), name);
  }
});

test('generation includes Rust std and preserves previous resources when a notice is missing', async t => {
  const { root, dependency, metadata } = await fixture(t);
  const sysroot = path.join(root, 'toolchain');
  const documentation = path.join(sysroot, 'share/doc/rust');
  await fs.mkdir(path.join(documentation, 'licenses'), { recursive: true });
  await fs.writeFile(path.join(documentation, 'COPYRIGHT-library.html'), '<html>Rust fixture notices</html>');
  for (const name of ['MIT.txt', 'Apache-2.0.txt']) await fs.writeFile(path.join(documentation, 'licenses', name), terms);
  const commandRunner = async command => command === 'rustc' ? sysroot : JSON.stringify(metadata);
  const result = await prepareLicenseResources({ root, commandRunner });
  assert.equal(result.packageCount, 1);
  assert.equal(await fs.readFile(path.join(result.destination, 'LICENSE'), 'utf8'), await fs.readFile(path.join(root, 'LICENSE'), 'utf8'));
  assert.equal((await fs.readdir(path.join(result.destination, 'rust-licenses'))).length, 2);
  const previous = await fs.readFile(path.join(result.destination, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  await fs.rm(path.join(dependency, 'LICENSE'));
  await assert.rejects(prepareLicenseResources({ root, commandRunner }), /Incomplete/);
  assert.equal(await fs.readFile(path.join(result.destination, 'THIRD-PARTY-NOTICES.txt'), 'utf8'), previous);
  assert.deepEqual(await fs.readdir(path.dirname(result.destination)), ['licenses']);
  await fs.writeFile(path.join(dependency, 'LICENSE'), terms);
  await fs.rm(path.join(documentation, 'licenses/Apache-2.0.txt'));
  await assert.rejects(prepareLicenseResources({ root, commandRunner }), /incomplete/);
  assert.equal(await fs.readFile(path.join(result.destination, 'THIRD-PARTY-NOTICES.txt'), 'utf8'), previous);
  await fs.writeFile(path.join(documentation, 'licenses/Apache-2.0.txt'), terms);
  await fs.rm(path.join(root, 'LICENSE'));
  await assert.rejects(prepareLicenseResources({ root, commandRunner }), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(result.destination, 'THIRD-PARTY-NOTICES.txt'), 'utf8'), previous);
});
