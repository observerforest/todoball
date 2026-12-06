import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectedPlatforms } from '../release/platforms.mjs';

const targets = [
  { platform: 'macos-latest', args: '--target universal-apple-darwin', mcpTarget: 'universal-apple-darwin',
    releasePlatform: 'macos', bundleDirectory: 'src-tauri/target/universal-apple-darwin/release/bundle' },
  { platform: 'windows-latest', args: '--bundles nsis', mcpTarget: 'x86_64-pc-windows-msvc',
    releasePlatform: 'windows', bundleDirectory: 'src-tauri/target/release/bundle' },
];

/**
 * Select runners before GitHub expands the build jobs.
 * @param {'both'|'windows'|'macos'} platforms Manual build choice or validated release scope.
 * @returns {{include: object[]}} Complete entries, with no excluded runner created.
 */
export function buildMatrix(platforms = 'both') {
  const selected = selectedPlatforms(platforms);
  return { include: targets.filter(target => selected.includes(target.releasePlatform)).map(target => ({ ...target })) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [platforms = 'both', ...extra] = process.argv.slice(2);
  if (extra.length) throw Error('Use build-matrix.mjs [both|windows|macos]');
  const matrix = JSON.stringify(buildMatrix(platforms));
  if (!process.env.GITHUB_OUTPUT) throw Error('GITHUB_OUTPUT is required');
  appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${matrix}\n`);
}
