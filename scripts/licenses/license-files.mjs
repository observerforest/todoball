import fs from 'node:fs/promises';
import path from 'node:path';

const noticeName = /^(licen[sc]e|copying|copyright|notice)([._-]|$)/i;

/**
 * Read a UTF-8 notice beneath a trusted directory without following child symlinks.
 * @param {string} directory Trusted root directory.
 * @param {string} relative Portable relative file path; absolute paths and traversal are rejected.
 * @returns {Promise<string>} Nonempty text; malformed, oversized or nonregular files reject.
 */
export async function readNoticeText(directory, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes('\0')
    || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative)
    || relative.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Invalid notice path');
  }
  let current = directory;
  const parts = relative.split('/');
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error(`Unsafe notice file: ${relative}`);
    }
    if (index === parts.length - 1 && stat.size > 10 * 1024 * 1024) throw new Error(`Oversized notice: ${relative}`);
  }
  const bytes = await fs.readFile(current);
  let text;
  // Preserve a BOM so snapshot hashes describe the original bytes, not normalized text.
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error(`Invalid UTF-8 notice: ${relative}`); }
  if (!text.trim() || /[\u0000-\u0008\u000b\u000e-\u001f]/.test(text)) throw new Error(`Invalid notice text: ${relative}`);
  return text;
}

/**
 * Collect package-supplied license, copyright and notice files, including notice directories.
 * @param {string} directory Cargo package directory.
 * @param {string|null} explicitFile Optional Cargo license_file relative path.
 * @returns {Promise<{path: string, text: string}[]>} Sorted full texts; symlinks and malformed notices reject.
 */
export async function readPackageNotices(directory, explicitFile = null) {
  const candidates = (await fs.readdir(directory)).filter(name => noticeName.test(name));
  if (explicitFile !== null && explicitFile !== undefined) {
    // Validate even when the declared file duplicates a discovered candidate.
    await readNoticeText(directory, explicitFile);
    candidates.push(explicitFile);
  }
  const files = new Map();
  async function visit(relative) {
    const stat = await fs.lstat(path.join(directory, relative));
    if (stat.isSymbolicLink()) throw new Error(`Unsafe notice file: ${relative}`);
    if (stat.isDirectory()) {
      for (const child of (await fs.readdir(path.join(directory, relative))).sort()) await visit(`${relative}/${child}`);
    } else {
      files.set(relative, { path: relative, text: await readNoticeText(directory, relative) });
    }
  }
  for (const relative of [...new Set(candidates)].sort()) await visit(relative);
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Determine whether collected files include license terms rather than only an SPDX inventory or copyright list.
 * @param {{path: string}[]} files Collected package notices.
 * @param {string|null} explicitFile Declared Cargo license_file, when present.
 * @returns {boolean} Whether a license-bearing file is present; this is a collection check, not legal review.
 */
export function hasLicenseText(files, explicitFile = null) {
  return files.some(file => file.path === explicitFile || /(^|\/)(licen[sc]e|copying)([._-]|$)/i.test(file.path)
    && !/\.spdx$/i.test(file.path));
}
