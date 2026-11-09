import fs from 'node:fs/promises';
import path from 'node:path';
import { readNoticeText } from './license-files.mjs';

/**
 * Include the active Rust standard library notices, which Cargo package metadata does not contain.
 * @param {string} sysroot Active rustc sysroot, using the same toolchain as the release build.
 * @param {string} destination Existing staging directory.
 * @returns {Promise<void>} Writes official Rust copyright and all installed license texts; incomplete toolchains reject.
 */
export async function writeStandardLibraryNotices(sysroot, destination) {
  const documentation = path.join(sysroot, 'share/doc/rust');
  let copyright;
  try { copyright = await readNoticeText(documentation, 'COPYRIGHT-library.html'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    copyright = await readNoticeText(documentation, 'COPYRIGHT.html');
  }
  const names = (await fs.readdir(path.join(documentation, 'licenses'))).sort();
  if (!names.includes('MIT.txt') || !names.includes('Apache-2.0.txt')) throw new Error('Rust toolchain license texts are incomplete');
  const files = [];
  for (const name of names) {
    if (!/^[A-Za-z0-9.+_-]+\.txt$/.test(name)) throw new Error('Unexpected Rust license file');
    files.push({ name, text: await readNoticeText(documentation, `licenses/${name}`) });
  }
  await fs.mkdir(path.join(destination, 'rust-licenses'));
  await fs.writeFile(path.join(destination, 'RUST-THIRD-PARTY-NOTICES.html'), copyright);
  for (const file of files) await fs.writeFile(path.join(destination, 'rust-licenses', file.name), file.text);
}
