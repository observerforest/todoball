/**
 * Resolve the native executables required by a desktop target.
 * @param {string|undefined} target Rust target triple; a universal Mac includes both native architectures.
 * @param {string} [platform=process.platform] Build host platform, used only without an explicit target.
 * @param {string} [arch=process.arch] Build host architecture, used only without an explicit target.
 * @returns {{key: string, triple: string, executable: string}[]} Native build and resource layouts; unsupported targets fail closed.
 */
export function mcpTargets(target, platform = process.platform, arch = process.arch) {
  const layouts = {
    'aarch64-apple-darwin': ['darwin-arm64', 'float-todo-mcp'],
    'x86_64-apple-darwin': ['darwin-x64', 'float-todo-mcp'],
    'x86_64-pc-windows-msvc': ['win-x64', 'float-todo-mcp.exe'],
    'aarch64-pc-windows-msvc': ['win-arm64', 'float-todo-mcp.exe'],
  };
  const hosts = {
    'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin',
    'win32-x64': 'x86_64-pc-windows-msvc', 'win32-arm64': 'aarch64-pc-windows-msvc',
  };
  const chosen = target || hosts[`${platform}-${arch}`];
  const triples = chosen === 'universal-apple-darwin' ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [chosen];
  return triples.map(triple => {
    if (!layouts[triple]) throw new Error(`Unsupported MCP target: ${target || `${platform}-${arch}`}`);
    const [key, executable] = layouts[triple];
    return { key, triple, executable };
  });
}
