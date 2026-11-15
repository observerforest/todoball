import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const targets = [
  { platform: 'macos-latest', args: '--target universal-apple-darwin', mcpTarget: 'universal-apple-darwin',
    releasePlatform: 'macos', bundleDirectory: 'src-tauri/target/universal-apple-darwin/release/bundle' },
  { platform: 'windows-latest', args: '--bundles nsis', mcpTarget: 'x86_64-pc-windows-msvc',
    releasePlatform: 'windows', bundleDirectory: 'src-tauri/target/release/bundle' },
];

/**
 * Select runners before GitHub expands the build jobs; signed releases always use both.
 * @param {'both'|'windows'|'macos'} platforms Manual selection; omitted callers use both.
 * @param {boolean} signedRelease Whether this is the existing reusable release build.
 * @returns {{include: object[]}} Complete entries, with no excluded runner created.
 */
export function buildMatrix(platforms = 'both', signedRelease = false) {
  if (!['both', 'windows', 'macos'].includes(platforms) || typeof signedRelease !== 'boolean') throw Error('Invalid build platform selection');
  return { include: targets.filter(target => signedRelease || platforms === 'both' || target.releasePlatform === platforms).map(target => ({ ...target })) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [platforms = 'both', signed = 'false', ...extra] = process.argv.slice(2);
  if (extra.length || !['true', 'false'].includes(signed)) throw Error('Use build-matrix.mjs [both|windows|macos] [true|false]');
  const matrix = JSON.stringify(buildMatrix(platforms, signed === 'true'));
  if (!process.env.GITHUB_OUTPUT) throw Error('GITHUB_OUTPUT is required');
  appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${matrix}\n`);
}
