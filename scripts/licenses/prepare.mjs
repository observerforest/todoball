import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { noticeTargets, readCargoGraphs } from './cargo-graph.mjs';
import { writeDependencyNotices } from './dependency-notices.mjs';
import { writeStandardLibraryNotices } from './rust-notices.mjs';
import { readNoticeText } from './license-files.mjs';
import { runCommand } from '../mcp/command.mjs';

/**
 * Generate complete desktop licensing resources without building binaries or accessing application data.
 * @param {object} options Generation settings.
 * @param {string} options.root Repository root containing both Cargo projects.
 * @param {string|undefined} options.target Optional release target; absent covers every supported release platform.
 * @param {Function} options.commandRunner Process runner, injectable for isolated tests.
 * @returns {Promise<{destination: string, packageCount: number, targets: string[]}>} Completed output; failure preserves the previous output.
 */
export async function prepareLicenseResources({ root, target, commandRunner = runCommand }) {
  const targets = noticeTargets(target);
  const graphs = await readCargoGraphs(root, targets, commandRunner);
  const sysroot = (await commandRunner('rustc', ['--print', 'sysroot'], { cwd: root, capture: true })).trim();
  if (!path.isAbsolute(sysroot) || /[\r\n\0]/.test(sysroot)) throw new Error('Invalid rustc sysroot');
  const resources = path.join(root, 'src-tauri/resources');
  const destination = path.join(resources, 'licenses');
  await fs.mkdir(resources, { recursive: true });
  const stage = await fs.mkdtemp(path.join(resources, '.licenses-stage-'));
  try {
    await fs.writeFile(path.join(stage, 'LICENSE'), await readNoticeText(root, 'LICENSE'));
    const packageCount = await writeDependencyNotices(graphs, stage, path.join(root, 'scripts/licenses'));
    await writeStandardLibraryNotices(sysroot, stage);
    const backup = path.join(resources, '.licenses-previous');
    // Never silently delete a leftover backup from an interrupted replacement.
    try { await fs.lstat(backup); throw new Error('A previous license-resource backup requires inspection'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let previous = false;
    try { await fs.rename(destination, backup); previous = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { await fs.rename(stage, destination); }
    catch (error) { if (previous) await fs.rename(backup, destination); throw error; }
    if (previous) await fs.rm(backup, { recursive: true });
    return { destination, packageCount, targets };
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--target')) throw new Error('Usage: prepare.mjs [--target <rust-target>]');
  const result = await prepareLicenseResources({ root: fileURLToPath(new URL('../../', import.meta.url)), target: args[1] });
  console.log(`Desktop notices ready: ${result.packageCount} packages; ${result.targets.join(', ')}`);
}
