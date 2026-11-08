/**
 * Select the official Node runtimes required by a Tauri target.
 * @param {string|undefined} target Rust target triple, including universal-apple-darwin.
 * @param {string} platform Build host platform, used only without an explicit target.
 * @param {string} arch Build host architecture, used only without an explicit target.
 * @returns {string[]} Runtime keys; unsupported targets fail instead of shipping a wrong binary.
 */
export function runtimeTargets(target, platform = process.platform, arch = process.arch) {
  const targets = {
    'universal-apple-darwin': ['darwin-arm64', 'darwin-x64'],
    'aarch64-apple-darwin': ['darwin-arm64'],
    'x86_64-apple-darwin': ['darwin-x64'],
    'x86_64-pc-windows-msvc': ['win-x64'],
    'aarch64-pc-windows-msvc': ['win-arm64'],
  };
  if (target) {
    if (!targets[target]) throw new Error(`Unsupported MCP bundle target: ${target}`);
    return targets[target];
  }
  const key = `${platform === 'win32' ? 'win' : platform}-${arch}`;
  if (!['darwin-arm64', 'darwin-x64', 'win-x64', 'win-arm64'].includes(key)) {
    throw new Error(`Unsupported MCP bundle host: ${key}`);
  }
  return [key];
}
