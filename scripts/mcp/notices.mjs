import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Collect the redistributed Rust dependency licenses from Cargo's resolved package graph.
 * @param {object[]} metadata Target-filtered Cargo metadata responses for the built architectures.
 * @param {string} destination Generated resource directory.
 * @returns {Promise<void>} Writes package versions, license expressions and complete license texts; missing notices fail the build.
 */
export async function writeNativeNotices(metadata, destination) {
  const packages = new Map();
  for (const graph of metadata) {
    const resolved = new Set(graph.resolve.nodes.map(node => node.id));
    for (const item of graph.packages) {
      if (item.source && resolved.has(item.id)) packages.set(item.id, item);
    }
  }
  const notices = [];
  for (const item of [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) {
    const directory = path.dirname(item.manifest_path);
    const candidates = (await fs.readdir(directory)).filter(name => /^(licen[sc]e|copying|copyright|notice)([._-]|$)/i.test(name));
    if (item.license_file) candidates.push(item.license_file);
    const texts = [];
    for (const name of new Set(candidates)) {
      const file = path.resolve(directory, name);
      if (!file.startsWith(directory + path.sep)) throw new Error(`License escapes dependency directory: ${item.name}`);
      const stat = await fs.stat(file);
      if (stat.isFile()) texts.push(`${name}\n${await fs.readFile(file, 'utf8')}`);
      if (stat.isDirectory()) {
        for (const child of await fs.readdir(file)) {
          const childPath = path.join(file, child);
          if ((await fs.stat(childPath)).isFile()) texts.push(`${name}/${child}\n${await fs.readFile(childPath, 'utf8')}`);
        }
      }
    }
    if (!texts.length) throw new Error(`Missing license text: ${item.name} ${item.version}`);
    notices.push(`${item.name} ${item.version}\nLicense: ${item.license || 'see license text'}\n\n${texts.join('\n\n')}`);
  }
  await fs.writeFile(path.join(destination, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n====================\n\n') + '\n');
}

/**
 * Include notices for the statically linked Rust standard library, outside Cargo's dependency graph.
 * @param {string} sysroot Active Rust toolchain root reported by rustc.
 * @param {string} destination Generated resource directory.
 * @returns {Promise<void>} Copies official copyright and full license texts; missing toolchain notices fail the build.
 */
export async function writeRustNotices(sysroot, destination) {
  const documentation = path.join(sysroot, 'share/doc/rust');
  let copyright;
  try { copyright = await fs.readFile(path.join(documentation, 'COPYRIGHT-library.html')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    copyright = await fs.readFile(path.join(documentation, 'COPYRIGHT.html'));
  }
  if (!copyright.length) throw new Error('Rust standard library copyright notices are empty');
  await fs.writeFile(path.join(destination, 'RUST-THIRD-PARTY-NOTICES.html'), copyright);
  const licenses = path.join(documentation, 'licenses');
  const output = path.join(destination, 'rust-licenses');
  await fs.mkdir(output);
  const files = await fs.readdir(licenses);
  if (!files.includes('MIT.txt') || !files.includes('Apache-2.0.txt')) throw new Error('Rust toolchain license texts are incomplete');
  for (const name of files) {
    if (!name.endsWith('.txt')) throw new Error(`Unexpected Rust license file: ${name}`);
    await fs.copyFile(path.join(licenses, name), path.join(output, name));
  }
}
