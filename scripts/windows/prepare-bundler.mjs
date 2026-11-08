import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { downloadAsset } from './download-asset.mjs';

// Keep this manifest aligned with the locked CLI's official bundler source:
// https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.4/crates/tauri-bundler/src/bundle/windows/nsis/mod.rs
const manifest = JSON.parse(await readFile(new URL('./bundler-tools.json', import.meta.url), 'utf8'));
const cli = JSON.parse(await readFile(new URL('../../node_modules/@tauri-apps/cli/package.json', import.meta.url), 'utf8'));
if (cli.version !== manifest.cliVersion) throw new Error('Update pinned installer tools for the installed Tauri CLI version');
const [option, cacheRoot, ...extra] = process.argv.slice(2);
if (option !== '--cache-dir' || !cacheRoot || !path.isAbsolute(cacheRoot) || extra.length) {
  throw new Error('Usage: node scripts/windows/prepare-bundler.mjs --cache-dir <absolute Tauri cache directory>');
}

const temporary = await mkdtemp(path.join(tmpdir(), 'float-todo-bundler-'));
const run = promisify(execFile);
try {
  const archive = path.join(temporary, manifest.archive.name);
  const plugin = path.join(temporary, manifest.plugin.name);
  await downloadAsset(manifest.archive, archive);
  await downloadAsset(manifest.plugin, plugin);
  if (process.platform === 'win32') {
    await run('7z', ['x', '-y', `-o${temporary}`, archive], { timeout: 60_000 });
  } else {
    // Allows read-only artifact validation on the development Mac; never executes NSIS.
    await run('unzip', ['-q', archive, '-d', temporary], { timeout: 60_000 });
  }
  const prepared = path.join(temporary, manifest.archive.directory);
  const plugins = path.join(prepared, 'Plugins/x86-unicode/additional');
  await mkdir(plugins, { recursive: true });
  await cp(plugin, path.join(plugins, manifest.plugin.name));
  for (const name of manifest.requiredFiles) {
    if (!(await stat(path.join(prepared, name))).isFile()) throw new Error(`Missing installer tool: ${name}`);
  }
  const executable = await readFile(path.join(prepared, 'NSIS.exe'));
  if (createHash('sha1').update(executable).digest('hex') !== manifest.nsisExecutableSha1) {
    throw new Error('NSIS executable does not match the locked Tauri bundler');
  }
  await mkdir(cacheRoot, { recursive: true });
  const staging = await mkdtemp(path.join(cacheRoot, '.float-todo-nsis-'));
  try {
    await cp(prepared, staging, { recursive: true });
    const destination = path.join(cacheRoot, 'NSIS');
    await rm(destination, { recursive: true, force: true });
    await rename(staging, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  console.log('Official NSIS archive and plugin verified; installer tools are ready.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
