import { resolve } from 'node:path';
import { appendFileSync } from 'node:fs';
import { releaseMetadata } from './metadata.mjs';
import { selectedPlatforms } from './platforms.mjs';
import { collectArtifacts, prepareRelease } from './artifacts.mjs';
import { publishDraft } from './publish.mjs';
import { githubApi } from './github.mjs';

const [command, ...args] = process.argv.slice(2);
try {
  const metadata = releaseMetadata(process.cwd(), process.env);
  if (command === 'validate' && args.length === 0) {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `platforms=${metadata.platforms}\n`);
    console.log(`Validated ${metadata.tag} at ${metadata.commit} for ${metadata.platforms}`);
  } else if (command === 'validate-platform' && args.length === 1) {
    if (process.env.platforms !== metadata.platforms || !selectedPlatforms(metadata.platforms).includes(args[0])) {
      throw new Error('Build platform does not match the annotated release tag');
    }
  } else if (command === 'collect' && args.length === 3) collectArtifacts({ metadata, platform: args[0], source: resolve(args[1]), destination: resolve(args[2]) });
  else if (command === 'publish' && args.length === 1) {
    const plan = prepareRelease(metadata, resolve(args[0]));
    await publishDraft(plan, githubApi(process.env.GH_TOKEN));
    console.log(`Verified draft ${metadata.tag}; publish it manually after platform acceptance.`);
  } else throw new Error('Invalid release command');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
