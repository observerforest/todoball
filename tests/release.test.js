import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseMetadata } from '../scripts/release/metadata.mjs';
import { collectArtifacts, prepareRelease } from '../scripts/release/artifacts.mjs';
import { publishDraft } from '../scripts/release/publish.mjs';

const releaseNotes = 'Changes\n\n$(touch NEVER_EXECUTE) `echo unsafe` "quotes"\n';

function fixture(t, annotation = releaseNotes) {
  const root = mkdtempSync(join(tmpdir(), 'todoball-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  mkdirSync(join(root, 'src-tauri'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.6.0' }));
  writeFileSync(join(root, 'src-tauri/tauri.conf.json'), JSON.stringify({ version: '0.6.0' }));
  writeFileSync(join(root, 'src-tauri/Cargo.toml'), '[package]\nname = "fixture"\nversion = "0.6.0"\n');
  git('add', '.'); git('commit', '-qm', 'fixture');
  git('tag', '-a', 'v0.6.0', '-m', annotation);
  const env = { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/v0.6.0', GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_REPOSITORY: 'observerforest/todoball', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_WORKFLOW_REF: 'observerforest/todoball/.github/workflows/release.yml@refs/tags/v0.6.0' };
  return { root, git, env, notes: releaseNotes };
}

function platforms(t, selection) {
  const f = fixture(t, selection ? `${releaseNotes}\nPlatforms: ${selection}\n` : releaseNotes);
  const metadata = releaseMetadata(f.root, f.env);
  const assetsRoot = join(f.root, 'artifacts');
  for (const [platform, names] of Object.entries({ macos: ['TodoBall_0.6.0_universal.dmg', 'TodoBall.app.tar.gz', 'TodoBall.app.tar.gz.sig'], windows: ['TodoBall_0.6.0_x64-setup.exe', 'TodoBall_0.6.0_x64-setup.exe.sig'] })) {
    if (selection && selection !== 'both' && selection !== platform) continue;
    const source = join(f.root, platform); mkdirSync(source);
    for (const name of names) writeFileSync(join(source, name), name.endsWith('.sig') ? Buffer.from(`signature:${name}`).toString('base64') : `binary fixture ${name}`);
    collectArtifacts({ metadata, platform, source, destination: join(assetsRoot, platform) });
  }
  return { ...f, metadata, assetsRoot };
}

test('release requires annotated tag, matching versions, exact commit, repository and tag push', t => {
  const f = fixture(t);
  const metadata = releaseMetadata(f.root, f.env);
  assert.equal(metadata.version, '0.6.0'); assert.equal(metadata.notes, f.notes);
  assert.equal(metadata.platforms, 'both');
  for (const patch of [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REPOSITORY: 'someone/fork' }, { GITHUB_SHA: 'a'.repeat(40) }]) {
    assert.throws(() => releaseMetadata(f.root, { ...f.env, ...patch }));
  }
  writeFileSync(join(f.root, 'package.json'), JSON.stringify({ version: '0.6.1' }));
  assert.throws(() => releaseMetadata(f.root, f.env), /version/i);
  writeFileSync(join(f.root, 'package.json'), JSON.stringify({ version: '0.6.0' }));
  f.git('tag', '-d', 'v0.6.0'); f.git('tag', 'v0.6.0');
  assert.throws(() => releaseMetadata(f.root, f.env), /annotated/i);
});

test('a tag may explicitly select both platforms without exposing its trailer in update notes', t => {
  const f = platforms(t, 'both');
  assert.equal(f.metadata.platforms, 'both');
  const plan = prepareRelease(f.metadata, f.assetsRoot);
  const manifest = JSON.parse(plan.assets.find(item => item.name === 'latest.json').data);
  assert.equal(manifest.notes, releaseNotes);
  assert.deepEqual(Object.keys(manifest.platforms).sort(), ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64']);
});

test('Git signature armor is separate from the annotated platform field and release notes', t => {
  // The fixture exercises Git's message parsing and contains no signing key.
  const armor = '-----BEGIN PGP SIGNATURE-----\n\ndGVzdA==\n-----END PGP SIGNATURE-----\n';
  const f = fixture(t, `${releaseNotes}\nPlatforms: macos\n${armor}`);
  assert.equal(f.git('for-each-ref', '--format=%(contents:signature)', 'refs/tags/v0.6.0'), armor.trimEnd());
  const metadata = releaseMetadata(f.root, f.env);
  assert.equal(metadata.platforms, 'macos');
  assert.equal(metadata.notes, releaseNotes);
});

test('an ambiguous or invalid platform declaration cannot fall back to publishing both platforms', t => {
  const f = fixture(t);
  for (const annotation of [
    'Changes\n\nPlatforms:',
    'Changes\n\nPlatforms: linux',
    'Changes\n\nPlatforms: macos,windows',
    'Changes\n\nplatforms: macos',
    'Changes\n\nPlatforms：macos',
    'Changes\n\nPlatforms: macos\nPlatforms: macos',
    'Changes\n\nPlatforms: macos\nMore notes',
    'Platforms: macos',
  ]) {
    f.git('tag', '-f', '-a', 'v0.6.0', '-m', annotation);
    assert.throws(() => releaseMetadata(f.root, f.env), undefined, annotation);
  }
});

test('release validation exports only the selection and checks the runner before signing', t => {
  const f = fixture(t, `${releaseNotes}\nPlatforms: macos`);
  const output = join(f.root, 'job-output');
  const cli = fileURLToPath(new URL('../scripts/release/cli.mjs', import.meta.url));
  const env = { ...process.env, ...f.env, GITHUB_OUTPUT: output };
  const run = (args, extraEnv = {}) => spawnSync(process.execPath, [cli, ...args], {
    cwd: f.root, env: { ...env, ...extraEnv }, encoding: 'utf8',
  });
  const validate = run(['validate']);
  assert.equal(validate.status, 0, validate.stderr);
  assert.equal(readFileSync(output, 'utf8').trimEnd(), 'platforms=macos');
  const mac = run(['validate-platform', 'macos'], { platforms: 'macos' });
  assert.equal(mac.status, 0, mac.stderr);
  for (const [selected, runner] of [['macos', 'windows'], ['both', 'macos'], ['', 'macos']]) {
    const rejected = run(['validate-platform', runner], { platforms: selected });
    assert.notEqual(rejected.status, 0);
  }
});

for (const [platform, expectedTargets, installer, updater, alias] of [
  ['macos', ['darwin-aarch64', 'darwin-x86_64'], 'TodoBall_0.6.0_universal.dmg', 'TodoBall.app.tar.gz', 'TodoBall-mac.dmg'],
  ['windows', ['windows-x86_64'], 'TodoBall_0.6.0_x64-setup.exe', 'TodoBall_0.6.0_x64-setup.exe', 'TodoBall-windows.exe'],
]) {
  test(`a ${platform}-only tag produces exactly its installer, signed updater and manifest`, async t => {
    const f = platforms(t, platform);
    const plan = prepareRelease(f.metadata, f.assetsRoot);
    const manifest = JSON.parse(plan.assets.find(item => item.name === 'latest.json').data);
    assert.equal(f.metadata.platforms, platform);
    assert.equal(manifest.notes, releaseNotes);
    assert.deepEqual(Object.keys(manifest.platforms).sort(), expectedTargets);
    assert.deepEqual(plan.assets.map(item => item.name).sort(), [alias, updater, `${updater}.sig`, 'latest.json'].sort());
    assert.deepEqual(plan.assets.find(item => item.name === alias).data, readFileSync(join(f.assetsRoot, platform, installer)));
    for (const target of Object.values(manifest.platforms)) {
      assert.equal(target.url, `https://github.com/observerforest/todoball/releases/download/v0.6.0/${updater}`);
      assert.equal(target.signature, readFileSync(join(f.assetsRoot, platform, `${updater}.sig`), 'utf8'));
    }
    const fake = fakeApi(f.metadata);
    await publishDraft(plan, fake.api);
    assert.equal(fake.calls.find(call => call.method === 'POST').body.body, releaseNotes);
    assert.equal(fake.calls.filter(call => call.method === 'UPLOAD').length, 4);
  });
}

test('a selected Mac build still requires its own run, attempt, digest and signature file', t => {
  const f = platforms(t, 'macos');
  for (const patch of [{ runId: '999' }, { runAttempt: '2' }]) {
    assert.throws(() => prepareRelease({ ...f.metadata, ...patch }, f.assetsRoot), /workflow run/);
  }
  const installerPath = join(f.assetsRoot, 'macos/TodoBall_0.6.0_universal.dmg');
  const original = readFileSync(installerPath);
  writeFileSync(installerPath, 'altered installer');
  assert.throws(() => prepareRelease(f.metadata, f.assetsRoot), /integrity/);
  writeFileSync(installerPath, original);
  rmSync(join(f.assetsRoot, 'macos/TodoBall.app.tar.gz.sig'));
  assert.throws(() => prepareRelease(f.metadata, f.assetsRoot));
});

test('a Mac-only tag cannot stage or draft a Windows artifact', t => {
  const f = platforms(t, 'macos');
  const windows = join(f.root, 'windows');
  mkdirSync(windows);
  writeFileSync(join(windows, 'test.exe'), 'fixture installer');
  writeFileSync(join(windows, 'test.exe.sig'), 'dGVzdA==');
  assert.throws(() => collectArtifacts({ metadata: f.metadata, platform: 'windows', source: windows, destination: join(f.root, 'unexpected') }));
  mkdirSync(join(f.assetsRoot, 'windows'));
  assert.throws(() => prepareRelease(f.metadata, f.assetsRoot));
});

test('release manifest preserves filenames, fixed aliases, universal architectures and matching signatures', t => {
  const f = platforms(t);
  const release = prepareRelease(f.metadata, f.assetsRoot);
  const manifest = JSON.parse(release.assets.find(a => a.name === 'latest.json').data);
  assert.deepEqual(Object.keys(manifest.platforms).sort(), ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64']);
  assert.deepEqual(manifest.platforms['darwin-aarch64'], manifest.platforms['darwin-x86_64']);
  assert.equal(manifest.version, '0.6.0'); assert.equal(manifest.notes, f.notes);
  assert.match(manifest.platforms['windows-x86_64'].url, /v0.6.0\/TodoBall_0.6.0_x64-setup.exe$/);
  assert.equal(manifest.platforms['windows-x86_64'].signature, Buffer.from('signature:TodoBall_0.6.0_x64-setup.exe.sig').toString('base64'));
  assert.deepEqual(release.assets.find(a => a.name === 'TodoBall-mac.dmg').data, release.assets.find(a => a.name.endsWith('_universal.dmg')).data);
  assert.deepEqual(release.assets.find(a => a.name === 'TodoBall-windows.exe').data, release.assets.find(a => a.name.endsWith('-setup.exe')).data);
  assert.equal(release.assets.length, 8);
});

test('missing signatures, altered outputs, incomplete matrices and another run fail before publishing', t => {
  const f = platforms(t);
  rmSync(join(f.assetsRoot, 'windows/TodoBall_0.6.0_x64-setup.exe.sig'));
  assert.throws(() => prepareRelease(f.metadata, f.assetsRoot));
  assert.throws(() => collectArtifacts({ metadata: f.metadata, platform: 'windows', source: join(f.assetsRoot, 'windows'), destination: join(f.root, 'incomplete') }));
  assert.throws(() => prepareRelease({ ...f.metadata, runId: '999' }, f.assetsRoot));
});

function fakeApi(metadata, existing = null) {
  const calls = []; let release = existing;
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (path.startsWith('/git/ref/tags/')) return { object: { type: 'tag', sha: metadata.tagObject } };
    if (method === 'GET' && path.startsWith('/releases/tags/')) return release;
    if (method === 'POST' && path === '/releases') return (release = { id: 1, draft: true, tag_name: metadata.tag, target_commitish: metadata.commit, assets: [], ...body });
    if (method === 'GET' && path === '/releases/1') return release;
    if (method === 'UPLOAD') {
      const asset = { id: release.assets.length + 1, name: body.name, digest: `sha256:${body.sha256}` };
      release.assets.push(asset); return asset;
    }
    throw new Error(`Unexpected fake request ${method} ${path}`);
  };
  return { calls, api };
}

test('draft is created only from validated complete artifacts and tag notes are passed as data', async t => {
  const f = platforms(t); const release = prepareRelease(f.metadata, f.assetsRoot); const fake = fakeApi(f.metadata);
  await publishDraft(release, fake.api);
  const create = fake.calls.find(c => c.method === 'POST');
  assert.equal(create.body.draft, true); assert.equal(create.body.body, f.notes); assert.equal(create.body.target_commitish, f.metadata.commit);
  assert.equal(fake.calls.filter(c => c.method === 'UPLOAD').length, 8);
  await publishDraft(release, fake.api);
  assert.equal(fake.calls.filter(c => c.method === 'POST').length, 1);
  assert.equal(fake.calls.filter(c => c.method === 'UPLOAD').length, 8, 'identical rerun reuses draft assets');
});

test('published release, mismatched target, moved tag and conflicting asset refuse mutation', async t => {
  const f = platforms(t); const release = prepareRelease(f.metadata, f.assetsRoot);
  for (const patch of [{ draft: false }, { target_commitish: 'b'.repeat(40) }, { assets: [{ name: 'latest.json', digest: 'sha256:wrong' }] }]) {
    const fake = fakeApi(f.metadata, { id: 1, draft: true, tag_name: f.metadata.tag, target_commitish: f.metadata.commit, body: f.metadata.notes, assets: [], ...patch });
    await assert.rejects(publishDraft(release, fake.api));
    assert.equal(fake.calls.filter(c => c.method !== 'GET').length, 0);
  }
  const moved = fakeApi({ ...f.metadata, tagObject: 'c'.repeat(40) });
  await assert.rejects(publishDraft(release, moved.api)); assert.equal(moved.calls.filter(c => c.method !== 'GET').length, 0);
});

test('altered installer bytes and metadata from another attempt are rejected before the API is used', t => {
  const f = platforms(t);
  assert.throws(() => prepareRelease({ ...f.metadata, runAttempt: '2' }, f.assetsRoot), /workflow run/);
  writeFileSync(join(f.assetsRoot, 'windows/TodoBall_0.6.0_x64-setup.exe'), 'changed bytes');
  assert.throws(() => prepareRelease(f.metadata, f.assetsRoot), /integrity/);
});

test('release build guard only accepts the release workflow, not an arbitrary caller', t => {
  const f = fixture(t);
  assert.throws(() => releaseMetadata(f.root, { ...f.env, GITHUB_WORKFLOW_REF: 'observerforest/todoball/.github/workflows/other.yml@refs/tags/v0.6.0' }), /workflow/i);
});

test('failure during upload leaves a draft and a rerun adds only missing assets', async t => {
  const f = platforms(t); const release = prepareRelease(f.metadata, f.assetsRoot); const fake = fakeApi(f.metadata);
  let uploads = 0;
  await assert.rejects(publishDraft(release, async (...args) => {
    if (args[0] === 'UPLOAD' && ++uploads === 3) throw new Error('simulated bounded transport failure');
    return fake.api(...args);
  }), /transport failure/);
  await publishDraft(release, fake.api);
  assert.equal(fake.calls.filter(c => c.method === 'POST').length, 1);
  assert.equal(fake.calls.filter(c => c.method === 'UPLOAD').length, 8);
});

test('rerun refuses a draft whose release notes differ from the annotated tag', async t => {
  const f = platforms(t); const release = prepareRelease(f.metadata, f.assetsRoot);
  const fake = fakeApi(f.metadata, { id: 1, draft: true, tag_name: f.metadata.tag, target_commitish: f.metadata.commit, body: 'different notes', assets: [] });
  await assert.rejects(publishDraft(release, fake.api), /notes/i);
  assert.equal(fake.calls.filter(c => c.method !== 'GET').length, 0);
});
