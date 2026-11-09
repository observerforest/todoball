import { resolve } from 'node:path';
import { releaseMetadata } from './metadata.mjs';
import { collectArtifacts, prepareRelease } from './artifacts.mjs';
import { publishDraft } from './publish.mjs';
import { githubApi } from './github.mjs';

const [command, ...args] = process.argv.slice(2);
try {
  const metadata = releaseMetadata(process.cwd(), process.env);
  if (command === 'validate' && args.length === 0) console.log(`Validated ${metadata.tag} at ${metadata.commit}`);
  else if (command === 'collect' && args.length === 3) collectArtifacts({ metadata, platform: args[0], source: resolve(args[1]), destination: resolve(args[2]) });
  else if (command === 'publish' && args.length === 1) {
    const plan = prepareRelease(metadata, resolve(args[0]));
    await publishDraft(plan, githubApi(process.env.GH_TOKEN));
    console.log(`Verified draft ${metadata.tag}; publish it manually after platform acceptance.`);
  } else throw new Error('Invalid release command');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
