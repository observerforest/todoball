import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { selectedPlatforms } from './platforms.mjs';

const patterns = { macos: [/\.dmg$/, /\.app\.tar\.gz$/, /\.app\.tar\.gz\.sig$/], windows: [/\.exe$/, /\.exe\.sig$/] };
const hash = data => createHash('sha256').update(data).digest('hex');
const filesBelow = (directory, skipApp = false) => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  if (entry.isSymbolicLink()) throw new Error('Release artifacts must not contain symbolic links');
  if (entry.isDirectory()) return skipApp && entry.name.endsWith('.app') ? [] : filesBelow(join(directory, entry.name), skipApp);
  if (!entry.isFile()) throw new Error('Release artifact is not a regular file');
  return [join(directory, entry.name)];
});
function select(platform, files) {
  if (!patterns[platform]) throw new Error('Unknown release platform');
  return patterns[platform].map(pattern => {
    const found = files.filter(file => pattern.test(file));
    if (found.length !== 1) throw new Error(`Expected exactly one ${platform} artifact matching ${pattern}`);
    return found[0];
  });
}
function asset(name, data) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(name)) throw new Error('Unsafe release asset name');
  return { name, data, sha256: hash(data) };
}

/**
 * Stage the already-verified platform output and bind it to this tag and workflow run.
 * @param {{metadata:object, platform:'macos'|'windows', source:string, destination:string}} options Verified build identity and isolated staging paths.
 * @returns {void} Writes curated files and an integrity manifest; does not run any artifact.
 */
export function collectArtifacts({ metadata, platform, source, destination }) {
  if (!selectedPlatforms(metadata.platforms).includes(platform)) throw new Error('Platform not selected by release tag');
  const files = select(platform, filesBelow(source, true));
  const assets = files.map(file => asset(basename(file), readFileSync(file)));
  mkdirSync(destination, { recursive: true });
  if (readdirSync(destination).length) throw new Error('Artifact staging directory must be empty');
  for (let i = 0; i < files.length; i++) copyFileSync(files[i], join(destination, assets[i].name));
  writeFileSync(join(destination, 'build-metadata.json'), JSON.stringify({ ...metadata, platform, files: assets.map(({ name, sha256 }) => ({ name, sha256 })) }, null, 2));
}

function verifiedFiles(metadata, directory, platform) {
  const path = join(directory, platform);
  const metadataPath = join(path, 'build-metadata.json');
  const files = filesBelow(path).filter(file => file !== metadataPath);
  const build = JSON.parse(readFileSync(metadataPath, 'utf8'));
  if (build.platform !== platform || Object.keys(metadata).some(key => metadata[key] !== build[key])) throw new Error('Build does not belong to this release workflow run');
  const selected = select(platform, files);
  if (files.length !== selected.length || build.files.length !== selected.length) throw new Error('Unexpected release artifact files');
  return selected.map(file => {
    const item = asset(basename(file), readFileSync(file));
    if (!item.data.length || build.files.find(f => f.name === item.name)?.sha256 !== item.sha256) throw new Error('Release artifact integrity check failed');
    return item;
  });
}

function updaterTarget(metadata, binary, signature) {
  if (signature.name !== `${binary.name}.sig`) throw new Error('Updater signatures must match the original artifact names');
  const encoded = signature.data.toString('utf8').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Updater signature is not base64 encoded');
  return { url: `https://github.com/${metadata.repository}/releases/download/${metadata.tag}/${encodeURIComponent(binary.name)}`, signature: encoded };
}

/**
 * Verify exactly the selected outputs and prepare their installers and updater manifest.
 * @param {object} metadata Current validated tag, platform selection and run identity.
 * @param {string} directory Current-run downloads, one subdirectory per selected platform.
 * @returns {{metadata:object, assets:Array<{name:string,data:Buffer,sha256:string}>}} In-memory upload plan.
 */
export function prepareRelease(metadata, directory) {
  const selected = selectedPlatforms(metadata.platforms);
  const entries = readdirSync(directory, { withFileTypes: true });
  if (entries.length !== selected.length || entries.some(entry => !entry.isDirectory() || !selected.includes(entry.name))) {
    throw new Error('Downloaded platforms do not match the annotated release tag');
  }
  const assets = [];
  const platforms = {};
  for (const platform of selected) {
    const files = verifiedFiles(metadata, directory, platform);
    if (platform === 'macos') {
      const [installer, updater, signature] = files;
      const target = updaterTarget(metadata, updater, signature);
      platforms['darwin-aarch64'] = target;
      platforms['darwin-x86_64'] = target;
      if (metadata.platforms === 'both') assets.push(installer);
      assets.push(asset('TodoBall-mac.dmg', installer.data), updater, signature);
    } else {
      const [installer, signature] = files;
      platforms['windows-x86_64'] = updaterTarget(metadata, installer, signature);
      assets.push(installer, signature, asset('TodoBall-windows.exe', installer.data));
    }
  }
  const manifest = { version: metadata.version, notes: metadata.notes, pub_date: metadata.date, platforms };
  assets.push(asset('latest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)));
  if (new Set(assets.map(item => item.name)).size !== assets.length) throw new Error('Release asset names collide');
  return { metadata, assets };
}
