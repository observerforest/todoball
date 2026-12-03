/**
 * @typedef {object} ConnectionContext
 * @property {string|null} [executablePath] Verified absolute path to the native MCP executable installed with the desktop app.
 * @property {string|null} [dataDirectory] Current app/MCP data directory; never inferred from a username.
 * @property {boolean} [preview] Browser-only previews must not advertise desktop paths.
 */

const PLACEHOLDERS = {
  executablePath: '<ABSOLUTE_MCP_EXECUTABLE_PATH>',
  dataDirectory: '<ABSOLUTE_TODOBALL_DATA_DIRECTORY>',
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
    config: { mcpServers: { 'todoball': {
      type: 'stdio',
      command: paths.executablePath || PLACEHOLDERS.executablePath,
      args: [],
      env: { TODOBALL_DIR: paths.dataDirectory || PLACEHOLDERS.dataDirectory },
    } } },
  };
}

const copy = {
  zh: {
    title: '接入 TodoBall',
    service: '请为当前支持本地 stdio MCP 的客户端连接 TodoBall，用于读写你记下的事项、提醒和个人约定。若工具已可用，直接 read_protocol。',
    prerequisites: '原生 MCP 程序已随桌面 App 安装，无需 Node。只需配置连接，不要克隆仓库、下载源码、安装 Node 或依赖。',
    paths: '以下路径由桌面 App 生成，只适用于这台电脑。只合并 todoball 项，保留其他服务；同名项指向不同目录时先确认。移动或重装 App 后重新复制配置。',
    preview: '这是浏览器预览示例，含占位符，不能用于连接。请在已安装的桌面 App 中复制本机配置；缺项先询问用户，不猜路径或自行安装。',
    unavailable: '内置 MCP 尚未就绪，无法生成连接配置。请先在桌面 App 中检查安装，不要克隆项目或安装依赖。',
    restart: '如果使用 WorkBuddy，完成配置后重启 WorkBuddy，再在 MCP 列表中检查 TodoBall 并按客户端提示确认信任。',
    verify: '接入后调用 read_protocol 获取规则和个人约定，再用 list_todos 核对数据目录。返回路径开头的 ~ 代表当前用户的主目录。只读即可验证连接。以后每次读写待办前用 read_protocol 检查：仍记得对应内容时传 known_content_version，忘记时不传版本获取全文；无需重复这份接入说明。',
  },
  en: {
    title: 'Connect TodoBall',
    service: 'Connect this client to TodoBall’s existing local stdio MCP server to read and write your captured items, reminders and personal conventions. If its tools already work, call read_protocol directly.',
    prerequisites: 'The native MCP executable is installed with the desktop app and does not require Node. Configure the connection only. Do not clone repositories, download source code, install Node or dependencies.',
    paths: 'These paths come from the desktop app and apply only to this computer. Merge only todoball, preserving other servers. Confirm before replacing an existing entry that points elsewhere. Copy a fresh configuration after moving or reinstalling the app.',
    preview: 'This browser preview contains placeholders and cannot be used to connect. Copy the device configuration from the installed desktop app. Ask the user about missing items; do not guess paths or install anything.',
    unavailable: 'Bundled MCP is not ready, so no connection configuration is available. Check the desktop app installation first; do not clone the project or install dependencies.',
    restart: 'If you use WorkBuddy, restart it after configuration, then check TodoBall in its MCP list and follow the client’s trust prompt.',
    verify: 'After connecting, call read_protocol for rules and personal conventions, then list_todos to verify the data directory. A leading ~ in the result stands for the current user’s home directory. Validate with reads only. Before each later task read or write, check read_protocol: pass known_content_version only while you remember its contents; otherwise omit it for the full text. This setup text is no longer needed.',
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
    words.restart,
    words.verify,
  ].join('\n\n');
}
