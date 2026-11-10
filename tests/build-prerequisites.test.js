import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareBundle } from '../scripts/prepare-bundle.mjs';
import { prepareLicenseResources } from '../scripts/licenses/prepare.mjs';

const workflow = await fs.readFile(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8');
const config = JSON.parse(await fs.readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const nativeTest = workflow.indexOf('run: cargo test --locked --manifest-path src-tauri/Cargo.toml --lib');
const prerequisiteCommands = [...workflow.slice(0, nativeTest).matchAll(/^\s+run: (npm run prepare:(?:mcp|bundle) -- --target \$\{\{ matrix\.mcpTarget \}\})$/gm)].map(match => match[1]);

for (const target of ['universal-apple-darwin', 'x86_64-pc-windows-msvc']) {
  test(`clean ${target} CI prepares every configured resource before desktop native tests`, async t => {
    assert.ok(nativeTest >= 0, 'desktop native test remains in the workflow');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'todoball-ci-resources-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const dependency = path.join(root, 'dependency');
    const rustDocumentation = path.join(root, 'toolchain/share/doc/rust');
    for (const directory of [dependency, path.join(root, 'scripts/licenses'), path.join(rustDocumentation, 'licenses')]) await fs.mkdir(directory, { recursive: true });
    const terms = 'Permission is hereby granted for this isolated CI fixture.\n';
    await fs.writeFile(path.join(root, 'LICENSE'), terms);
    await fs.writeFile(path.join(dependency, 'LICENSE'), terms);
    await fs.writeFile(path.join(root, 'scripts/licenses/sources.json'), '[]');
    await fs.writeFile(path.join(rustDocumentation, 'COPYRIGHT-library.html'), '<html>Fixture Rust notices</html>');
    for (const name of ['MIT.txt', 'Apache-2.0.txt']) await fs.writeFile(path.join(rustDocumentation, 'licenses', name), terms);
    const metadata = { packages: [{ id: 'root', name: 'todoball', source: null }, {
      id: 'fixture', name: 'fixture-dependency', version: '1.0.0', license: 'MIT',
      source: 'registry+https://github.com/rust-lang/crates.io-index', manifest_path: path.join(dependency, 'Cargo.toml'),
      repository: 'https://example.invalid/fixture', license_file: null,
    }], resolve: { root: 'root', nodes: [{ id: 'root' }, { id: 'fixture' }] } };
    const prepareMcpFixture = async () => {
      await fs.mkdir(path.join(root, 'src-tauri/resources/mcp'), { recursive: true });
      await fs.writeFile(path.join(root, 'src-tauri/resources/mcp/manifest.json'), '{}');
    };
    const commandRunner = async (command, args) => {
      if (args[0] === path.join(root, 'scripts/legal/prepare.mjs')) return '';
      if (args[0] === path.join(root, 'scripts/mcp/prepare.mjs')) { await prepareMcpFixture(); return ''; }
      if (command === 'cargo' && args[0] === 'fetch') return '';
      if (args[0] === path.join(root, 'scripts/licenses/prepare.mjs')) {
        await prepareLicenseResources({ root, target: args.at(-1), commandRunner: async executable =>
          executable === 'rustc' ? path.join(root, 'toolchain') : JSON.stringify(metadata) });
        return '';
      }
      throw new Error('Unexpected prerequisite command');
    };
    for (const command of prerequisiteCommands) {
      if (command.startsWith('npm run prepare:bundle')) await prepareBundle({ root, target, env: {}, commandRunner });
      else await prepareMcpFixture();
    }
    for (const resource of Object.keys(config.bundle.resources)) {
      assert.ok((await fs.stat(path.join(root, 'src-tauri', resource))).isDirectory(), `${resource} is needed by tauri-build`);
    }
    assert.match(await fs.readFile(path.join(root, 'src-tauri/resources/licenses/THIRD-PARTY-NOTICES.txt'), 'utf8'), /fixture-dependency/);
  });
}
