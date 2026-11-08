import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { builtinModules } from 'node:module';

/**
 * Bundle the existing MCP implementation and its JS dependencies without changing tool behavior.
 * @param {string} root Repository root.
 * @param {string} stage Generated output directory.
 * @returns {Promise<void>} Writes self-contained ESM and notices; non-builtin external imports fail the build.
 */
export async function bundleServer(root, stage) {
  const result = await build({
    absWorkingDir: root, entryPoints: ['mcp/server.mjs'], outfile: path.join(stage, 'server.mjs'),
    bundle: true, platform: 'node', format: 'esm', target: 'node22', metafile: true,
    sourcemap: false, legalComments: 'linked',
    banner: { js: "import { createRequire as createBundledRequire } from 'node:module'; const require = createBundledRequire(import.meta.url);" },
  });
  const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));
  for (const output of Object.values(result.metafile.outputs)) {
    for (const item of output.imports) {
      if (item.external && !builtins.has(item.path)) throw new Error(`Unbundled MCP dependency: ${item.path}`);
    }
  }
  const packages = new Set();
  for (const input of Object.keys(result.metafile.inputs)) {
    if (!input.includes('node_modules/')) continue;
    let directory = path.dirname(path.resolve(root, input));
    while (directory !== root && directory !== path.dirname(directory)) {
      try {
        const info = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
        if (info.name && info.version) { packages.add(directory); break; }
        directory = path.dirname(directory);
      }
      catch { directory = path.dirname(directory); }
    }
  }
  const notices = [];
  for (const directory of [...packages].sort()) {
    const info = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
    const files = (await fs.readdir(directory)).filter(name => /^(licen[sc]e|copying|notice)([.-]|$)/i.test(name));
    if (!files.length) throw new Error(`Missing dependency license: ${info.name}`);
    const texts = await Promise.all(files.map(name => fs.readFile(path.join(directory, name), 'utf8')));
    notices.push(`${info.name} ${info.version}\nLicense: ${info.license}\n\n${texts.join('\n\n')}`);
  }
  await fs.writeFile(path.join(stage, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n====================\n\n'));
}
