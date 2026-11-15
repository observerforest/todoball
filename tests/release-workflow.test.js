import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('test installers build only when manually dispatched or called by the release workflow', () => {
  const triggers = read('.github/workflows/build.yml').split('\non:')[1].split('\npermissions:')[0];
  assert.match(triggers, /\n  workflow_dispatch:/);
  assert.match(triggers, /\n  workflow_call:/);
  assert.doesNotMatch(triggers, /\n  (push|pull_request|schedule):/);
});

test('release workflow waits for complete reusable build and only creates a draft through the publisher', () => {
  const source = read('.github/workflows/release.yml');
  assert.match(source, /tags: \['v\*'\]/);
  assert.match(source, /uses: \.\/\.github\/workflows\/build.yml/);
  assert.match(source, /needs: \[validate, build\]/);
  assert.equal((source.match(/contents: write/g) ?? []).length, 1);
  assert.match(source, /node scripts\/release\/cli.mjs publish/);
  assert.match(source, /cancel-in-progress: false/);
  assert.doesNotMatch(source, /secrets: inherit|tauri-action|gh release create/);
});

test('normal builds disable updater signing and release mode preserves every original build gate', () => {
  const source = read('.github/workflows/build.yml');
  assert.match(source, /workflow_call:/); assert.match(source, /signedRelease:/);
  assert.match(source, /--config scripts\/release\/unsigned.json/);
  assert.match(source, /node scripts\/release\/cli.mjs validate/);
  for (const gate of ['npm test', 'npm test --prefix mcp', 'npm run prepare:bundle', 'npm run test:mcp-bundle', 'npm run test:mcp-native', 'cargo test --locked --manifest-path mcp/native/Cargo.toml', "python -m unittest discover -s scripts/shortcuts -p 'test_*.py'", 'cargo test --locked --manifest-path src-tauri/Cargo.toml --lib', 'bash scripts/test-apple-reminders.sh', "python -m unittest discover -s scripts/macos -p 'test_*.py'", 'python scripts/check-macos-bundle.py', './scripts/mcp/check-windows-imports.ps1']) assert.ok(source.includes(gate), gate);
  assert.equal((source.match(/TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\./g) ?? []).length, 1);
  assert.equal((source.match(/TAURI_SIGNING_PRIVATE_KEY_PASSWORD: \$\{\{ secrets\./g) ?? []).length, 1);
  const afterChecks = source.indexOf('Stage verified signed release artifacts');
  assert.ok(afterChecks > source.indexOf('./scripts/mcp/check-windows-imports.ps1'));
  assert.doesNotMatch(source, /contents: write/);
});

test('all external actions in the release trust chain use immutable commit references', () => {
  for (const path of ['.github/workflows/build.yml', '.github/workflows/release.yml']) {
    for (const [, reference] of read(path).matchAll(/uses:\s+([^\s#]+)/g)) {
      if (!reference.startsWith('./')) assert.match(reference, /@[a-f0-9]{40}$/, reference);
    }
  }
});

test('release artifacts use attempt-specific upload and download names without overwriting previous evidence', () => {
  const build = read('.github/workflows/build.yml');
  const release = read('.github/workflows/release.yml');
  assert.ok(build.includes('name: release-${{ matrix.releasePlatform }}-${{ github.run_attempt }}'), 'upload name must include this attempt');
  assert.ok(release.includes('name: release-macos-${{ github.run_attempt }}'), 'Mac download must use this attempt');
  assert.ok(release.includes('name: release-windows-${{ github.run_attempt }}'), 'Windows download must use this attempt');
  assert.doesNotMatch(build, /overwrite:\s*true/);
});


test('manual platform selection cannot reduce reusable release builds', () => {
  const source = read('.github/workflows/build.yml').replaceAll('\r\n', '\n');
  const dispatch = source.split('  workflow_dispatch:')[1].split('  workflow_call:')[0];
  assert.match(dispatch, /platforms:/);
  assert.match(dispatch, /type: choice/);
  assert.match(dispatch, /default: both/);
  for (const choice of ['both', 'windows', 'macos']) assert.match(dispatch, new RegExp(`- ${choice}\\b`));
  const call = source.split('  workflow_call:')[1].split('\npermissions:')[0];
  assert.doesNotMatch(call, /platforms:/, 'reusable callers cannot choose a partial release');
  assert.match(source, /matrix: \$\{\{ fromJSON\(needs\.select-platforms\.outputs\.matrix\) \}\}/);
  assert.match(source, /node scripts\/ci\/build-matrix\.mjs.*inputs\.signedRelease/);
  const release = read('.github/workflows/release.yml');
  assert.doesNotMatch(release, /platforms:/);
  assert.match(release, /signedRelease: true/);
});
