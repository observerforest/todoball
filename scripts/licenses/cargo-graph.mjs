import path from 'node:path';
import { runCommand } from '../mcp/command.mjs';

export const releaseTargets = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc'];

/**
 * Resolve supported release platforms without adding product architectures.
 * @param {string|undefined} target Optional native target or universal-apple-darwin; absent selects all release targets.
 * @returns {string[]} Rust targets accepted by this product's license collection.
 */
export function noticeTargets(target) {
  if (target === undefined) return [...releaseTargets];
  if (target === 'universal-apple-darwin') return releaseTargets.slice(0, 2);
  if (!releaseTargets.includes(target)) throw new Error(`Unsupported license target: ${target}`);
  return [target];
}

/**
 * Read both locked Cargo graphs for each selected release target without compiling or downloading.
 * @param {string} root Repository root.
 * @param {string[]} targets Supported Rust target triples.
 * @param {Function} commandRunner Injectable process runner, primarily for isolated tests.
 * @returns {Promise<object[]>} Target/component-labelled Cargo metadata; a missing cache or lock mismatch rejects.
 */
export async function readCargoGraphs(root, targets, commandRunner = runCommand) {
  if (!Array.isArray(targets) || !targets.length) throw new Error('No license targets selected');
  const graphs = [];
  for (const target of targets) {
    noticeTargets(target);
    for (const component of ['src-tauri', 'mcp/native']) {
      const output = await commandRunner('cargo', ['metadata', '--locked', '--offline', '--format-version', '1',
        '--manifest-path', path.join(root, component, 'Cargo.toml'), '--filter-platform', target], { cwd: root, capture: true });
      let metadata;
      try { metadata = JSON.parse(output); }
      catch { throw new Error(`Invalid Cargo metadata: ${component} ${target}`); }
      graphs.push({ component, target, metadata });
    }
  }
  return graphs;
}

/**
 * Combine the resolved graphs conservatively, including build-time dependencies present in Cargo metadata.
 * @param {{component: string, target: string, metadata: object}[]} graphs Labelled target-filtered metadata.
 * @returns {object[]} Deduplicated packages with component/target coverage; malformed or unresolved entries reject.
 */
export function collectResolvedPackages(graphs) {
  if (!Array.isArray(graphs) || !graphs.length) throw new Error('Missing Cargo metadata');
  const packages = new Map();
  for (const { component, target, metadata } of graphs) {
    if (!['src-tauri', 'mcp/native'].includes(component) || !releaseTargets.includes(target)
      || !Array.isArray(metadata?.packages) || !Array.isArray(metadata.resolve?.nodes) || !metadata.resolve.nodes.length
      || typeof metadata.resolve.root !== 'string') throw new Error('Malformed Cargo dependency graph');
    const byId = new Map(metadata.packages.map(item => [item.id, item]));
    if (byId.size !== metadata.packages.length || !byId.has(metadata.resolve.root)) throw new Error('Incomplete Cargo package graph');
    for (const node of metadata.resolve.nodes) {
      const item = byId.get(node.id);
      if (!item) throw new Error('Resolved Cargo package is missing metadata');
      if (node.id === metadata.resolve.root) continue;
      if (typeof item.name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(item.name)
        || typeof item.version !== 'string' || !/^[0-9][A-Za-z0-9.+-]*$/.test(item.version)
        || typeof item.manifest_path !== 'string' || !path.isAbsolute(item.manifest_path)
        || typeof item.source !== 'string' || !/^(registry\+|git\+https:\/\/)/.test(item.source)
        || item.license !== null && (typeof item.license !== 'string' || !item.license.trim() || /[\r\n\0]/.test(item.license))) {
        throw new Error('Malformed or unsupported Cargo dependency metadata');
      }
      if (!item.license && !item.license_file) throw new Error(`Missing license declaration: ${item.name} ${item.version}`);
      if (item.repository !== null && item.repository !== undefined) {
        let url;
        try { url = new URL(item.repository); } catch { throw new Error(`Invalid repository URL: ${item.name}`); }
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error(`Unsafe repository URL: ${item.name}`);
      }
      const existing = packages.get(item.id);
      if (existing && (existing.license !== item.license || existing.license_file !== item.license_file
        || existing.repository !== item.repository)) throw new Error(`Conflicting dependency metadata: ${item.name}`);
      const record = existing || { ...item, coverage: new Set() };
      record.coverage.add(`${component}: ${target}`);
      packages.set(item.id, record);
    }
  }
  if (!packages.size) throw new Error('No third-party Cargo dependencies resolved');
  return [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}
