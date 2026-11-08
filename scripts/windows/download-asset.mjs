import { createHash } from 'node:crypto';
import { open, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';

/**
 * Download one pinned official GitHub release asset and reject altered content.
 * GitHub CLI handles authentication and redirects; no downloaded program is run.
 * @param {{repository: string, assetId: number, sha256: string}} asset Pinned asset metadata.
 * @param {string} destination Temporary output file, removed if download or verification fails.
 * @returns {Promise<void>} Resolves only after the SHA-256 matches.
 */
export async function downloadAsset(asset, destination) {
  const output = await open(destination, 'wx');
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('gh', ['api', '-H', 'Accept: application/octet-stream',
        `repos/${asset.repository}/releases/assets/${asset.assetId}`], {
        stdio: ['ignore', output.fd, 'inherit'], timeout: 120_000,
      });
      child.once('error', reject);
      child.once('close', (code, signal) => code === 0 ? resolve()
        : reject(new Error(`Official asset download failed (${signal || code})`)));
    });
    await output.close();
    const digest = createHash('sha256').update(await readFile(destination)).digest('hex');
    if (digest !== asset.sha256) throw new Error('Official asset SHA-256 mismatch');
  } catch (error) {
    await output.close();
    await rm(destination, { force: true });
    throw error;
  }
}
