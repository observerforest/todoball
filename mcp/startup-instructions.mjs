import { createProtocolStore } from './protocol-store.mjs';

const base = 'Before each task read or write, call read_protocol. Pass known_content_version only while you still remember the contents of that content_version; unchanged: true means reuse them, otherwise read the returned full protocol. Omit known_content_version on first use or if the contents are forgotten. Use write_protocol only when the user asks to change conventions, after a fresh full read without known_content_version, passing its revision as expected_revision. Use list_todos to check tasks and local time.';
const collection = 'Automatic collection was ON when this server started. When the user expresses something they intend to do and have not finished, check read_protocol and, if permitted by its current settings and personal conventions, record it without waiting for a “save this” request. Missing time or detail is not a reason to skip it or ask questions just to fill gaps. Recording is an additional action: acknowledge it briefly, then continue the normal answer. Personal conventions take precedence over this shortcut. This startup reminder may become outdated; follow the current protocol.';

/**
 * Build the connection-time reminder without changing the current protocol or its version.
 * @param {boolean} autoCollect Validated saved switch; only true adds the reminder.
 * @returns {string} Base instructions with an optional, explicitly provisional collection reminder.
 */
export function protocolInstructions(autoCollect = false) {
  return autoCollect === true ? `${base}\n\n${collection}` : base;
}

/**
 * Read the existing switch once during server startup, without writing files or obtaining a lock.
 * @param {string} directory Shared task data directory, already resolved by the MCP host.
 * @returns {string} Startup instructions; unreadable or unavailable protocols never imply opt-in.
 */
export function readStartupInstructions(directory) {
  try { return protocolInstructions(createProtocolStore(directory).read().autoCollect); }
  // Keep discovery usable; read_protocol still reports the original storage error.
  catch { return protocolInstructions(false); }
}
