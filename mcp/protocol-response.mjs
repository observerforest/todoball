import { fullProtocolText, protocolText } from '../src/protocol/content.js';
import { protocolContentVersion } from './protocol-version.mjs';

/**
 * Return either the complete protocol or a small conditional-read result from one saved snapshot.
 * @param {{notes: string, autoCollect: boolean, revision: string|null, updatedAt: number|null}} value Validated saved conventions.
 * @param {'zh'|'en'} language Requested protocol language.
 * @param {string|undefined} knownVersion Version whose contents the caller still remembers; omit to force a full read.
 * @returns {object} MCP text and structured content, preserving current write metadata even when unchanged.
 */
export function protocolReadResult(value, language, knownVersion) {
  const full = fullProtocolText(language, value.notes, value.autoCollect);
  const version = protocolContentVersion(language, full, value.notes, value.autoCollect);
  const unchanged = knownVersion === version;
  const metadata = {
    protocol_version: 1, content_version: version, unchanged,
    revision: value.revision, updated_at: value.updatedAt,
  };
  const footer = `content_version: ${version}\nunchanged: ${unchanged}\nrevision: ${JSON.stringify(value.revision)}\nupdated_at: ${value.updatedAt === null ? 'null' : new Date(value.updatedAt).toISOString()}`;
  const message = language === 'en' ? 'Protocol unchanged. Use the contents you remember.' : '协议未变化，沿用已记住的内容。';
  return {
    content: [{ type: 'text', text: `${unchanged ? message : full}\n\n${footer}` }],
    structuredContent: unchanged ? metadata : {
      ...metadata, builtin_protocol: protocolText(language, value.autoCollect),
      auto_collect: value.autoCollect, personal_notes: value.notes, full_protocol: full,
    },
  };
}
