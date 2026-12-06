import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseReleaseNotes } from './platforms.mjs';

export const REPOSITORY = 'observerforest/todoball';

/**
 * Validate a stable annotated tag against the checkout and all app version sources.
 * @param {string} root Repository checkout, never an installed app/data directory.
 * @param {Record<string, string | undefined>} env GitHub Actions event identity.
 * @returns {{repository:string, tag:string, tagObject:string, commit:string, version:string, notes:string, platforms:string, date:string, runId:string, runAttempt:string}} Immutable release identity and selected platforms.
 */
export function releaseMetadata(root, env) {
  if (env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REPOSITORY !== REPOSITORY) throw new Error('Release signing requires a tag push in the release repository');
  const match = /^refs\/tags\/(v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)))$/.exec(env.GITHUB_REF ?? '');
  if (!match) throw new Error('Release requires a stable vX.Y.Z tag');
  if (env.GITHUB_WORKFLOW_REF !== `${REPOSITORY}/.github/workflows/release.yml@${env.GITHUB_REF}`) throw new Error('Signed releases must originate from the release workflow');
  if (!/^\d+$/.test(env.GITHUB_RUN_ID ?? '') || !/^\d+$/.test(env.GITHUB_RUN_ATTEMPT ?? '')) throw new Error('Release requires a workflow run identity');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 15_000, maxBuffer: 256 * 1024 });
  const ref = env.GITHUB_REF;
  if (git('cat-file', '-t', ref).trim() !== 'tag') throw new Error('Release requires an annotated tag');
  // Git separates a signed tag's signature from its annotation. NULs separate
  // the fields so multiline notes are never interpreted as commands or headers.
  const fields = git('for-each-ref', '--format=%(objectname)%00%(taggerdate:unix)%00%(contents)%00%(contents:signature)', ref).slice(0, -1).split('\0');
  if (fields.length !== 4) throw new Error('Invalid annotated release tag');
  const [tagObject, seconds, contents, signature] = fields;
  if (!/^\d+$/.test(seconds) || !contents.endsWith(signature)) throw new Error('Invalid annotated release tag');
  const { notes, platforms } = parseReleaseNotes(contents.slice(0, contents.length - signature.length));
  const commit = git('rev-parse', `${tagObject}^{commit}`).trim();
  if (commit !== env.GITHUB_SHA || commit !== git('rev-parse', 'HEAD').trim()) throw new Error('Release tag and checkout commit do not match');
  const cargo = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
  const packageSection = cargo.match(/^\[package\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1];
  const versions = [JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version, packageSection?.match(/^version\s*=\s*"([^"]+)"\s*$/m)?.[1]];
  if (versions.some(version => version !== match[2])) throw new Error('Tag and package.json, tauri.conf.json, Cargo.toml versions must agree');
  return { repository: REPOSITORY, tag: match[1], tagObject, commit, version: match[2], notes, platforms, date: new Date(Number(seconds) * 1000).toISOString(), runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT };
}
