import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { nextProtocol, parseProtocol, PROTOCOL_FILE } from '../src/protocol/model.js';
import { acquireProtocolLock } from './protocol-lock.mjs';

/**
 * Access the same personal conventions file as the desktop app.
 * @param {string} directory Task data directory.
 * @param {string|undefined} lockDirectory Local lock shared with native writes; tests may supply an isolated path.
 * @param {object} [source] Per-call directory checks repeated inside the write lock.
 * @returns {{read: () => object, write: (notes: string, expectedRevision: string|null) => object}} Reads and atomic revision-checked writes; iCloud still uses file synchronization, not distributed locking.
 */
export function createProtocolStore(directory, lockDirectory, source) {
  const file = path.join(directory, PROTOCOL_FILE);
  function read() {
    try { return parseProtocol(fs.readFileSync(file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (fs.existsSync(path.join(directory, '.protocol.json.icloud'))) throw new Error('protocol_not_ready');
      return parseProtocol(null);
    }
  }
  return {
    read,
    write(notes, expectedRevision) {
      const release = acquireProtocolLock(lockDirectory);
      const revision = randomUUID();
      const temporary = path.join(directory, `.protocol.mcp.${revision}.tmp`);
      try {
        source?.check();
        const current = read();
        if (current.revision !== expectedRevision) throw new Error('protocol_conflict');
        const next = nextProtocol(notes, Date.now(), revision, current.autoCollect);
        if (source) source.prepare();
        else fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify(next, null, 2));
        fs.renameSync(temporary, file);
        return next;
      } finally {
        try { fs.rmSync(temporary, { force: true }); }
        finally { release(); }
      }
    },
  };
}
