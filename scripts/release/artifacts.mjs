import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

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
  const files = select(platform, filesBelow(source, true));
  const assets = files.map(file => asset(basename(file), readFileSync(file)));
  mkdirSync(destination, { recursive: true });
  if (readdirSync(destination).length) throw new Error('Artifact staging directory must be empty');
  for (let i = 0; i < files.length; i++) copyFileSync(files[i], join(destination, assets[i].name));
  writeFileSync(join(destination, 'build-metadata.json'), JSON.stringify({ ...metadata, platform, files: assets.map(({ name, sha256 }) => ({ name, sha256 })) }, null, 2));
}

/**
 * Validate both platform outputs before producing installers, aliases and updater manifest.
 * @param {object} metadata Current validated tag/run identity.
 * @param {string} directory Downloaded current-run artifacts, with macos and windows subdirectories.
 * @returns {{metadata:object, assets:Array<{name:string,data:Buffer,sha256:string}>}} In-memory upload plan; never executes packaged code.
 */
export function prepareRelease(metadata, directory) {
  const assets = [];
  const platformAssets = {};
  for (const platform of Object.keys(patterns)) {
    const path = join(directory, platform);
    const build = JSON.parse(readFileSync(join(path, 'build-metadata.json'), 'utf8'));
    if (build.platform !== platform || Object.keys(metadata).some(key => metadata[key] !== build[key])) throw new Error('Build does not belong to this release workflow run');
    const files = filesBelow(path).filter(file => basename(file) !== 'build-metadata.json');
    const selected = select(platform, files);
    if (files.length !== selected.length || build.files.length !== selected.length) throw new Error('Unexpected release artifact files');
    platformAssets[platform] = selected.map(file => {
      const item = asset(basename(file), readFileSync(file));
      if (!item.data.length || build.files.find(f => f.name === item.name)?.sha256 !== item.sha256) throw new Error('Release artifact integrity check failed');
      assets.push(item); return item;
    });
  }
  const [macInstaller, macUpdater, macSignature] = platformAssets.macos;
  const [windowsInstaller, windowsSignature] = platformAssets.windows;
  if (macSignature.name !== `${macUpdater.name}.sig` || windowsSignature.name !== `${windowsInstaller.name}.sig`) throw new Error('Updater signatures must match the original artifact names');
  const target = (binary, signature) => {
    const encoded = signature.data.toString('utf8').trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Updater signature is not base64 encoded');
    return { url: `https://github.com/${metadata.repository}/releases/download/${metadata.tag}/${encodeURIComponent(binary.name)}`, signature: encoded };
  };
  const mac = target(macUpdater, macSignature);
  const manifest = { version: metadata.version, notes: metadata.notes, pub_date: metadata.date, platforms: { 'darwin-aarch64': mac, 'darwin-x86_64': mac, 'windows-x86_64': target(windowsInstaller, windowsSignature) } };
  assets.push(asset('TodoBall-mac.dmg', macInstaller.data), asset('TodoBall-windows.exe', windowsInstaller.data), asset('latest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)));
  if (new Set(assets.map(item => item.name)).size !== assets.length) throw new Error('Release asset names collide');
  return { metadata, assets };
}
