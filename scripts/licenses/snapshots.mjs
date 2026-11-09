import path from 'node:path';
import { createHash } from 'node:crypto';
import { readNoticeText } from './license-files.mjs';

/**
 * Read audited text snapshots only when their package version, upstream revision and digest still match.
 * @param {object} item Resolved Cargo package with repository and local manifest path.
 * @param {string} snapshotRoot Directory containing sources.json and immutable notice text snapshots.
 * @param {object[]} sources Parsed source manifest entries.
 * @returns {Promise<object[]>} Verified notice texts and public provenance; no network fallback occurs.
 */
export async function readSnapshotNotices(item, snapshotRoot, sources) {
  const matches = sources.filter(source => source.name === item.name && source.version === item.version);
  if (matches.length !== 1) throw new Error(`Missing or duplicate source snapshot: ${item.name} ${item.version}`);
  const source = matches[0];
  const vcs = JSON.parse(await readNoticeText(path.dirname(item.manifest_path), '.cargo_vcs_info.json'));
  if (source.repository !== item.repository || source.license !== item.license
    || !/^[a-f0-9]{40}$/.test(source.revision) || source.revision !== vcs.git?.sha1
    || source.packagePath !== vcs.path_in_vcs || !Array.isArray(source.files) || !source.files.length) {
    throw new Error(`Source snapshot does not match locked package: ${item.name} ${item.version}`);
  }
  const files = [];
  for (const file of source.files) {
    if (typeof file.path !== 'string' || /[\r\n\0]/.test(file.path)
      || path.posix.isAbsolute(file.path) || path.win32.isAbsolute(file.path)
      || typeof file.url !== 'string' || !file.url.startsWith('https://') || /[\r\n\0]/.test(file.url)
      || file.explanation !== undefined && (typeof file.explanation !== 'string' || /[\r\n\0]/.test(file.explanation))
      || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error(`Malformed source snapshot: ${item.name}`);
    const url = new URL(file.url);
    if (url.username || url.password) throw new Error(`Unsafe source snapshot URL: ${item.name}`);
    const text = await readNoticeText(snapshotRoot, file.local);
    const digest = createHash('sha256').update(text).digest('hex');
    if (digest !== file.sha256) throw new Error(`Source snapshot checksum mismatch: ${item.name} ${file.path}`);
    files.push({ path: file.path, text, url: file.url, sha256: digest, explanation: file.explanation });
  }
  return files;
}

/**
 * Load the checked-in provenance manifest for license files missing from published Cargo packages.
 * @param {string} snapshotRoot Directory containing sources.json.
 * @returns {Promise<object[]>} Manifest entries; invalid JSON and non-array manifests reject.
 */
export async function readSnapshotManifest(snapshotRoot) {
  const sources = JSON.parse(await readNoticeText(snapshotRoot, 'sources.json'));
  if (!Array.isArray(sources)) throw new Error('Malformed source snapshot manifest');
  return sources;
}
