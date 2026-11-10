import { createHash } from 'node:crypto';

/**
 * Identify effective instructions without persisting a counter or coupling it to write revisions.
 * @param {'zh'|'en'} language Requested protocol language.
 * @param {string} full Complete rendered protocol, including bundled instructions.
 * @param {string} notes Raw personal notes; distinguishes empty notes from the displayed placeholder.
 * @param {boolean} autoCollect Effective automatic-collection choice.
 * @returns {string} Opaque content fingerprint shared with the native MCP implementation.
 */
export function protocolContentVersion(language, full, notes, autoCollect) {
  return createHash('sha256').update(JSON.stringify([language, full, notes, autoCollect]), 'utf8').digest('hex');
}
