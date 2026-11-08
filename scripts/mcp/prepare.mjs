import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeTargets } from './targets.mjs';
import { verifiedArchive, stageRuntime, sha256 } from './runtime.mjs';
import { bundleServer } from './bundle.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const release = JSON.parse(await fs.readFile(new URL('./node-releases.json', import.meta.url), 'utf8'));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--target')) throw new Error('Usage: prepare.mjs [--target <rust-target>]');
const keys = runtimeTargets(args[1] || process.env.TAURI_ENV_TARGET_TRIPLE);
const resources = path.join(root, 'src-tauri', 'resources');
const destination = path.join(resources, 'mcp');
const cache = path.join(root, 'src-tauri', 'target', 'mcp-cache', release.version);
await fs.mkdir(resources, { recursive: true });
const stage = await fs.mkdtemp(path.join(resources, '.mcp-stage-'));
try {
  await bundleServer(root, stage);
  const runtimes = {};
  for (const key of keys) {
    console.log(`Preparing bundled MCP runtime: ${key} (Node ${release.version})`);
    const archive = await verifiedArchive(release, key, cache);
    runtimes[key] = await stageRuntime(release, key, archive, stage);
  }
  const app = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  await fs.writeFile(path.join(stage, 'manifest.json'), JSON.stringify({
    formatVersion: 1, appVersion: app.version, nodeVersion: release.version, runtimes,
    serverSha256: sha256(await fs.readFile(path.join(stage, 'server.mjs'))),
  }, null, 2) + '\n');
  // Only generated resources are replaced; a failed preparation leaves the previous bundle intact.
  const backup = path.join(resources, '.mcp-previous');
  await fs.rm(backup, { recursive: true, force: true });
  let previous = false;
  try { await fs.rename(destination, backup); previous = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await fs.rename(stage, destination); }
  catch (error) { if (previous) await fs.rename(backup, destination); throw error; }
  await fs.rm(backup, { recursive: true, force: true });
  console.log(`Bundled MCP ready for ${keys.join(', ')}`);
} finally { await fs.rm(stage, { recursive: true, force: true }); }
