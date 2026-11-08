/**
 * @typedef {object} ConnectionContext
 * @property {string|null} [nodePath] Verified executable path to the Node runtime installed with the desktop app.
 * @property {string|null} [serverPath] Verified absolute path to the bundled server.mjs.
 * @property {string|null} [dataDirectory] Current app/MCP data directory; never inferred from a username.
 * @property {boolean} [preview] Browser-only previews must not advertise desktop paths.
 */

const PLACEHOLDERS = {
  nodePath: '<ABSOLUTE_NODE_PATH>',
  serverPath: '<ABSOLUTE_MCP_SERVER_PATH>',
  dataDirectory: '<ABSOLUTE_FLOAT_TODO_DATA_DIRECTORY>',
};

function absolutePath(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(value) ? value : null;
}

/**
 * Build a client configuration example from runtime metadata, leaving unknowns explicit.
 * @param {ConnectionContext} context Known paths on this computer; preview ignores all paths.
 * @returns {{config: object, missing: string[]}} JSON-compatible example and fields an agent must resolve before use. This does not validate executable contents or grant access.
 */
export function connectionConfig(context = {}) {
  const source = context.preview ? {} : context;
  const paths = Object.fromEntries(Object.keys(PLACEHOLDERS).map(key => [key, absolutePath(source[key])]));
  return {
    missing: Object.keys(paths).filter(key => !paths[key]),
    config: { mcpServers: { 'float-todo': {
      type: 'stdio',
      command: paths.nodePath || PLACEHOLDERS.nodePath,
      args: [paths.serverPath || PLACEHOLDERS.serverPath],
      env: { FLOAT_TODO_DIR: paths.dataDirectory || PLACEHOLDERS.dataDirectory },
    } } },
  };
}

const copy = {
  zh: {
    title: '接入 Float Todo',
    service: '请为当前支持本地 stdio MCP 的客户端连接 Float Todo，用于读写待办、提醒和个人约定。若工具已可用，直接 read_protocol。',
    prerequisites: '运行环境和 MCP 服务已随桌面 App 安装。只需配置连接，不要克隆仓库、下载源码、安装 Node 或依赖。',
    paths: '以下路径由桌面 App 生成，只适用于这台电脑。只合并 float-todo 项，保留其他服务；同名项指向不同目录时先确认。移动或重装 App 后重新复制配置。',
    preview: '这是浏览器预览示例，含占位符，不能用于连接。请在已安装的桌面 App 中复制本机配置；缺项先询问用户，不猜路径或自行安装。',
    unavailable: '内置 MCP 尚未就绪，无法生成连接配置。请先在桌面 App 中检查安装，不要克隆项目或安装依赖。',
    verify: '接入后调用 read_protocol 获取规则和个人约定，再用 list_todos 核对数据目录，仅通过读取验证连接。以后开始协作直接 read_protocol，无需重复这份接入说明。',
  },
  en: {
    title: 'Connect Float Todo',
    service: 'Connect this client to an existing local stdio MCP server for Float Todo tasks, reminders and personal conventions. If its tools already work, call read_protocol directly.',
    prerequisites: 'The runtime and MCP server are installed with the desktop app. Configure the connection only. Do not clone repositories, download source code, install Node or dependencies.',
    paths: 'These paths come from the desktop app and apply only to this computer. Merge only float-todo, preserving other servers. Confirm before replacing an existing entry that points elsewhere. Copy a fresh configuration after moving or reinstalling the app.',
    preview: 'This browser preview contains placeholders and cannot be used to connect. Copy the device configuration from the installed desktop app. Ask the user about missing items; do not guess paths or install anything.',
    unavailable: 'Bundled MCP is not ready, so no connection configuration is available. Check the desktop app installation first; do not clone the project or install dependencies.',
    verify: 'After connecting, call read_protocol for rules and personal conventions, then list_todos to verify the data directory. Validate with reads only. For later sessions, start with read_protocol; this setup text is no longer needed.',
  },
};

/**
 * Provide only the context and configuration needed for a first connection.
 * @param {'zh'|'en'} language Guide language; unknown values use Chinese.
 * @param {ConnectionContext} context Optional runtime paths; unknowns remain placeholders.
 * @returns {string} Markdown instructions for a receiving agent, with no filesystem or client mutations.
 */
export function connectionGuide(language = 'zh', context = {}) {
  const words = copy[language === 'en' ? 'en' : 'zh'];
  const { config, missing } = connectionConfig(context);
  if (!context.preview && missing.length) return `# ${words.title}\n\n${words.unavailable}`;
  // Backticks in a legitimate filename must not terminate the Markdown fence.
  const json = JSON.stringify(config, null, 2).replace(/`/g, '\\u0060');
  return [
    `# ${words.title}`,
    ...(context.preview ? [words.preview] : [words.service, words.prerequisites, words.paths]),
    `\`\`\`json\n${json}\n\`\`\``,
    words.verify,
  ].join('\n\n');
}
