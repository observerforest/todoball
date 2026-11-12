import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseProtocolText } from '../../src/protocol/content.js';
import { autoCollectRule } from '../../src/protocol/auto-collect-rule.js';
import { protocolMessages } from '../../src/protocol/messages.js';
import { protocolInstructions } from '../../mcp/startup-instructions.mjs';

/**
 * Generate native compile-time protocol text from the desktop's canonical messages.
 * @param {string} root Repository root; no user files or saved conventions are read.
 * @returns {Promise<void>} Writes only the ignored native build input, keeping both interfaces in sync.
 */
export async function generateProtocolContent(root) {
  const content = Object.fromEntries(['zh', 'en'].map(language => [language, {
    builtin: baseProtocolText(language),
    autoCollectOn: autoCollectRule(language, true),
    autoCollectOff: autoCollectRule(language, false),
    personalHeading: protocolMessages[language].protocolPersonalHeading,
    emptyNotes: protocolMessages[language].protocolNoNotes,
  }]));
  const directory = path.join(root, 'mcp/native/generated');
  // Build input only; not a saved setting or part of the read_protocol response schema.
  content.startupInstructions = { on: protocolInstructions(true), off: protocolInstructions(false) };
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'protocol-content.json'), JSON.stringify(content, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await generateProtocolContent(fileURLToPath(new URL('../../', import.meta.url)));
}
