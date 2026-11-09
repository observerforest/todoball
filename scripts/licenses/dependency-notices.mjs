import fs from 'node:fs/promises';
import path from 'node:path';
import { collectResolvedPackages } from './cargo-graph.mjs';
import { hasLicenseText, readPackageNotices } from './license-files.mjs';
import { readSnapshotManifest, readSnapshotNotices } from './snapshots.mjs';

/**
 * Write full dependency notices for the desktop and bundled MCP service, failing on incomplete collection.
 * @param {object[]} graphs Cargo graphs labelled by component and release target.
 * @param {string} destination Existing staging directory; only complete results are written.
 * @param {string} snapshotRoot Directory containing reviewed missing-license snapshots.
 * @returns {Promise<number>} Number of unique packages included; collection errors list every affected package.
 */
export async function writeDependencyNotices(graphs, destination, snapshotRoot) {
  const packages = collectResolvedPackages(graphs);
  const sources = await readSnapshotManifest(snapshotRoot);
  const notices = [], errors = [];
  for (const item of packages) {
    try {
      let files = await readPackageNotices(path.dirname(item.manifest_path), item.license_file);
      if (!hasLicenseText(files, item.license_file)) files = [...files, ...await readSnapshotNotices(item, snapshotRoot, sources)];
      const source = item.source.startsWith('registry+') ? `https://crates.io/crates/${item.name}/${item.version}`
        : item.repository;
      if (!source) throw new Error('No public source location');
      notices.push([
        `${item.name} ${item.version}`, `License declaration: ${item.license || 'see declared license file'}`,
        `Repository: ${item.repository || source}`, `Source code: ${source}`,
        `Included graphs: ${[...item.coverage].sort().join('; ')}`, '',
        ...files.flatMap(file => [file.path, ...(file.url ? [`Source: ${file.url}`, `SHA-256: ${file.sha256}`] : []),
          ...(file.explanation ? [file.explanation] : []), '', file.text, '']),
      ].join('\n'));
    } catch (error) {
      // Do not expose host filesystem paths in the generated artifact or in summarized collection failures.
      errors.push(`${item.name} ${item.version}: ${error.code ? `notice file ${error.code}` : error.message}`);
    }
  }
  if (errors.length) throw new Error(`Incomplete third-party notice collection (${errors.length} packages):\n${errors.join('\n')}`);
  const header = [
    'TodoBall third-party dependency notices', '',
    'Components: desktop application (src-tauri) and bundled native MCP service (mcp/native).',
    `Targets: ${[...new Set(graphs.map(graph => graph.target))].sort().join(', ')}`,
    `Unique resolved third-party packages: ${packages.length}`,
    'Coverage is the union of locked, target-filtered Cargo graphs and conservatively includes build dependencies.',
    'Upstream license declarations and supplied notices are preserved; this collection does not certify license compatibility.',
    'Dependencies retain their own licenses. The project Apache-2.0 license does not replace them.',
    'Source-code links identify the corresponding published package version, including MPL-covered source.', '',
  ].join('\n');
  await fs.writeFile(path.join(destination, 'THIRD-PARTY-NOTICES.txt'), `${header}\n${notices.join('\n====================\n\n')}\n`);
  return packages.length;
}
