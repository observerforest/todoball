import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const quotePattern = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wrappers = new Map(['""', "''", '``', '()', '[]', '{}', '<>', '（）', '【】', '《》', '“”', '‘’', '「」']
  .map(pair => [...pair]));

/**
 * Abbreviate the current home only when it starts a path in display text.
 * @param {string} home Actual home supplied by the operating system.
 * @returns {(text:string) => string} Formatter; paths outside this home keep their spelling.
 */
export function homePathDisplay(home) {
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(home);
  let pattern;
  if (windows) {
    const parts = home.replace(/^[\\/]{2}\?[\\/]UNC[\\/]/i, '\\\\')
      .replace(/^[\\/]{2}\?[\\/]/, '').split(/[\\/]+/).filter(Boolean);
    if (parts.length < 2) return text => text;
    const separator = String.raw`[\\/]+`; // Also matches backslashes in an embedded JSON diagnostic.
    const unc = !/^[a-z]:$/i.test(parts[0]);
    const prefix = unc ? String.raw`[\\/]{2,}(?:\?${separator}UNC${separator})?`
      : String.raw`(?:[\\/]{2,}\?${separator})?`;
    pattern = prefix + parts.map(quotePattern).join(separator);
  } else {
    const path = home.replace(/\/+$/, '');
    if (!path.startsWith('/')) return text => text;
    // JSON-formatted diagnostics can escape characters in a POSIX home name.
    const escaped = JSON.stringify(path).slice(1, -1);
    pattern = escaped === path ? quotePattern(path) : `(?:${quotePattern(escaped)}|${quotePattern(path)})`;
  }
  const before = "(^|file:///?|[\\s\"'`()\\[\\]{}<>=:;,#!?*~|：，；。！？、（）【】《》“”‘’「」])";
  const end = "[\\s\"'`)\\]}<>:;,!?*~|：，；。！？、）】》“”‘’」]";
  const after = `(?=$|${end}|\\.(?=$|${end})|${windows ? '[\\\\/]' : '/'})`;
  const match = new RegExp(before + pattern + after, windows ? 'gi' : 'g');
  const throughSeparator = windows ? /^[^\\/\r\n]+[\\/]/ : /^[^/\r\n]+\//;
  return text => text.replace(match, (found, beforeHome, offset) => {
    const tail = text.slice(offset + found.length);
    const closing = wrappers.get(beforeHome);
    if (closing && !/^[\\/]/.test(tail)) {
      const line = tail.split(/[\r\n]/, 1)[0];
      if (line.indexOf(closing) > 0) return found;
      if (tail.startsWith(closing)) return beforeHome + '~';
    }
    // A space or punctuation may belong to the same directory component, e.g. "Profile Archive/files".
    const continuation = tail.match(throughSeparator)?.[0];
    if (continuation && !/[\s"'`(\[{<=:：“‘（【《「]/u.test(continuation.at(-2))) return found;
    return beforeHome + '~';
  });
}

function displayStrings(value, display) {
  if (typeof value === 'string') return display(value);
  if (Array.isArray(value)) return value.map(item => displayStrings(item, display));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, displayStrings(item, display)]));
  }
  return value;
}

/** Apply path display to tool output and RPC errors, including errors constructed by the SDK. */
export class ToolDisplayTransport extends StdioServerTransport {
  /** @param {(text:string) => string} display Home-path formatter for this MCP process. */
  constructor(display) {
    super();
    this.display = display;
  }

  /** @param {object} message Outgoing JSON-RPC message. @returns {Promise<void>} SDK delivery promise. */
  send(message) {
    if (message.result?.content) return super.send({ ...message, result: displayStrings(message.result, this.display) });
    if (message.error) return super.send({ ...message, error: displayStrings(message.error, this.display) });
    return super.send(message);
  }
}
