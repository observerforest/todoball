import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { mcpTargets } from './targets.mjs';
import { generateProtocolContent } from './protocol-content.mjs';
import { sha256 } from './hash.mjs';
import { runCommand } from './command.mjs';
import { writeNativeNotices, writeRustNotices } from './notices.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--target')) throw new Error('Usage: prepare.mjs [--target <rust-target>]');
const targets = mcpTargets(args[1] || process.env.TAURI_ENV_TARGET_TRIPLE);
const resources = path.join(root, 'src-tauri/resources');
const destination = path.join(resources, 'mcp');
const manifestPath = path.join(root, 'mcp/native/Cargo.toml');
const targetDirectory = path.join(root, 'mcp/native/target');
await generateProtocolContent(root);
await fs.mkdir(resources, { recursive: true });
const stage = await fs.mkdtemp(path.join(resources, '.mcp-stage-'));
try {
  const binaries = {}, metadata = [];
  for (const target of targets) {
    console.log(`Building native MCP: ${target.key}`);
    const buildEnv = { ...process.env, ...(target.triple.endsWith('apple-darwin') ? { MACOSX_DEPLOYMENT_TARGET: '11.0' } : {}) };
    const flags = buildEnv.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') || buildEnv.RUSTFLAGS?.split(/\s+/).filter(Boolean) || [];
    const cargoHome = path.resolve(root, buildEnv.CARGO_HOME || path.join(os.homedir(), '.cargo'));
    flags.push('--remap-path-prefix', `${root}=float-todo`, '--remap-path-prefix', `${cargoHome}=cargo`);
    if (target.triple.endsWith('windows-msvc')) {
      // Only the child build receives this flag; the desktop's build environment is unchanged.
      flags.push('-C', 'target-feature=+crt-static');
    }
    buildEnv.CARGO_ENCODED_RUSTFLAGS = flags.join('\x1f');
    await runCommand('cargo', ['build', '--locked', '--release', '--manifest-path', manifestPath,
      '--target-dir', targetDirectory, '--target', target.triple], { cwd: root, env: buildEnv });
    const relative = `bin/${target.key}/${target.executable}`;
    const output = path.join(stage, relative);
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.copyFile(path.join(targetDirectory, target.triple, 'release', target.executable), output);
    if (target.key.startsWith('darwin-')) await fs.chmod(output, 0o755);
    const bytes = await fs.readFile(output);
    binaries[target.key] = { path: relative, sha256: sha256(bytes), size: bytes.length };
    metadata.push(JSON.parse(await runCommand('cargo', ['metadata', '--locked', '--format-version', '1',
      '--manifest-path', manifestPath, '--filter-platform', target.triple], { cwd: root, capture: true })));
    console.log(`Native MCP executable: ${target.key}, ${(bytes.length / 1048576).toFixed(2)} MiB`);
  }
  await writeNativeNotices(metadata, stage);
  await writeRustNotices((await runCommand('rustc', ['--print', 'sysroot'], { cwd: root, capture: true })).trim(), stage);
  const app = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  await fs.writeFile(path.join(stage, 'manifest.json'), JSON.stringify({
    formatVersion: 2, implementation: 'native', appVersion: app.version, binaries,
  }, null, 2) + '\n');
  // Replace only generated resources; an unsuccessful build leaves the previous bundle intact.
  const backup = path.join(resources, '.mcp-previous');
  await fs.rm(backup, { recursive: true, force: true });
  let previous = false;
  try { await fs.rename(destination, backup); previous = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await fs.rename(stage, destination); }
  catch (error) { if (previous) await fs.rename(backup, destination); throw error; }
  await fs.rm(backup, { recursive: true, force: true });
  console.log(`Native MCP ready for ${targets.map(target => target.key).join(', ')}`);
} finally { await fs.rm(stage, { recursive: true, force: true }); }
