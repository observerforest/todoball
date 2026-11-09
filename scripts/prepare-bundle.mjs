import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcpTargets } from './mcp/targets.mjs';
import { noticeTargets } from './licenses/cargo-graph.mjs';
import { runCommand } from './mcp/command.mjs';

/**
 * Prepare legal assets, the native MCP service and complete notices for one desktop build target.
 * @param {object} options Preparation settings.
 * @param {string} options.root Repository root.
 * @param {string|undefined} options.target Explicit release target; otherwise use Tauri's target or the host.
 * @param {object} options.env Child environment, including TAURI_ENV_TARGET_TRIPLE when provided by Tauri.
 * @param {string} options.platform Host platform used only without an explicit or Tauri target.
 * @param {string} options.arch Host architecture used only without an explicit or Tauri target.
 * @param {Function} options.commandRunner Injectable command runner; tests substitute it to avoid builds and network I/O.
 * @returns {Promise<{target: string}>} Prepared release target. Failed prerequisites stop subsequent commands.
 */
export async function prepareBundle({ root, target, env = process.env, platform = process.platform,
  arch = process.arch, commandRunner = runCommand }) {
  const selectedTarget = target || env.TAURI_ENV_TARGET_TRIPLE || mcpTargets(undefined, platform, arch)[0].triple;
  const targets = noticeTargets(selectedTarget);
  const options = { cwd: root, env };
  await commandRunner(process.execPath, [path.join(root, 'scripts/legal/prepare.mjs')], options);
  await commandRunner(process.execPath, [path.join(root, 'scripts/mcp/prepare.mjs'), '--target', selectedTarget], options);
  // The desktop itself has not built yet. Fetch only its locked target dependencies
  // before the notice generator's intentionally offline metadata collection.
  for (const triple of targets) {
    await commandRunner('cargo', ['fetch', '--locked', '--manifest-path', path.join(root, 'src-tauri/Cargo.toml'),
      '--target', triple], options);
  }
  await commandRunner(process.execPath, [path.join(root, 'scripts/licenses/prepare.mjs'), '--target', selectedTarget], options);
  return { target: selectedTarget };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--target')) throw new Error('Usage: prepare-bundle.mjs [--target <rust-target>]');
  await prepareBundle({ root: fileURLToPath(new URL('../', import.meta.url)), target: args[1] });
}
