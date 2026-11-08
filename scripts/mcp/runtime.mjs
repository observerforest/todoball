import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

/** @param {Uint8Array} bytes Artifact contents. @returns {string} SHA-256 hex digest. */
export function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

/**
 * Download and verify a pinned official archive; never execute its contents here.
 * @param {object} release Pinned version and per-platform file/hash metadata.
 * @param {string} key Runtime platform key.
 * @param {string} cache Workspace-only artifact cache.
 * @returns {Promise<string>} Verified archive path, with bounded network access and no retries.
 */
export async function verifiedArchive(release, key, cache) {
  const artifact = release.artifacts[key];
  if (!artifact || !/^node-v[\d.]+-(darwin|win)-(arm64|x64)\.(tar\.gz|zip)$/.test(artifact.file)) {
    throw new Error(`Invalid Node artifact: ${key}`);
  }
  await fs.mkdir(cache, { recursive: true });
  const destination = path.join(cache, artifact.file);
  try {
    if (sha256(await fs.readFile(destination)) === artifact.sha256) return destination;
    throw new Error(`Cached Node checksum mismatch: ${destination}`);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const url = `https://nodejs.org/download/release/v${release.version}/${artifact.file}`;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Node download failed: ${response.status} ${url}`);
  const limit = 80 * 1024 * 1024;
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Node archive exceeded size limit');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (sha256(bytes) !== artifact.sha256) throw new Error(`Node checksum mismatch: ${artifact.file}`);
  const temporary = `${destination}.${process.pid}.tmp`;
  await fs.writeFile(temporary, bytes);
  await fs.rename(temporary, destination);
  return destination;
}

/**
 * Extract only the executable and license from an already verified official archive.
 * @param {object} release Pinned release metadata.
 * @param {string} key Runtime key.
 * @param {string} archive Checksum-verified archive path.
 * @param {string} stage Private generated staging directory.
 * @returns {Promise<object>} Runtime manifest entry; no system installation or executable launch.
 */
export async function stageRuntime(release, key, archive, stage) {
  const artifact = release.artifacts[key];
  const prefix = `node-v${release.version}-${key}`;
  const unpack = path.join(stage, `.unpack-${key}`);
  await fs.mkdir(unpack);
  const result = spawnSync('tar', ['-xf', archive, '-C', unpack, `${prefix}/${artifact.binary}`, `${prefix}/LICENSE`], {
    encoding: 'utf8', timeout: 60_000, windowsHide: true,
  });
  if (result.error || result.status !== 0) throw new Error(`Cannot extract Node ${key}: ${result.error?.message || result.stderr}`);
  const destination = path.join(stage, 'runtime', key);
  await fs.mkdir(destination, { recursive: true });
  const name = key.startsWith('win-') ? 'node.exe' : 'node';
  const binary = path.join(destination, name);
  await fs.copyFile(path.join(unpack, prefix, artifact.binary), binary);
  if (!key.startsWith('win-')) await fs.chmod(binary, 0o755);
  await fs.copyFile(path.join(unpack, prefix, 'LICENSE'), path.join(destination, 'LICENSE'));
  await fs.rm(unpack, { recursive: true });
  return { path: `runtime/${key}/${name}`, sha256: sha256(await fs.readFile(binary)), archiveSha256: artifact.sha256 };
}
