import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ownerMetadata, ownerIsGone } from './lock-owner.mjs';

/**
 * Serialize local desktop/MCP writes using a nonempty, atomically published directory.
 * @param {string} directory Fixed per-user lock path, independent of the client's environment.
 * @returns {() => void} Release only this owner's marker. Dead owners are reclaimed; unknown/live processes stay locked.
 */
export function acquireProtocolLock(directory = path.join(os.homedir(), '.todoball', 'locks', 'protocol')) {
  return acquireLock(directory, 'protocol_busy');
}

/**
 * Serialize complete task transactions with the desktop and native MCP on this machine.
 * @param {string} [directory] Local task lock directory; override for isolated tests.
 * @returns {() => void} Release handle. Throws data_busy when another live writer owns it.
 */
export function acquireTaskLock(directory = path.join(os.homedir(), '.todoball', 'locks', 'tasks')) {
  return acquireLock(directory, 'data_busy');
}

function acquireLock(directory, busy) {
  const parent = path.dirname(directory);
  fs.mkdirSync(parent, { recursive: true });
  const owner = `owner-${process.pid}-${randomUUID()}`;
  const candidate = path.join(parent, `.candidate-${owner}`);
  fs.mkdirSync(candidate);
  try {
    fs.writeFileSync(path.join(candidate, owner), ownerMetadata());
    for (let attempt = 0; attempt < 2; attempt++) {
      let existing;
      try { existing = fs.lstatSync(directory); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (existing && !existing.isDirectory()) throw new Error(busy);
      try {
        fs.renameSync(candidate, directory);
        return () => {
          try { fs.unlinkSync(path.join(directory, owner)); } catch {}
          try { fs.rmdirSync(directory); } catch {}
        };
      } catch (error) {
        if (!fs.existsSync(directory)) {
          // The competing owner can release between rename failing and this
          // check. Retry known contention within the existing attempt limit.
          if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') continue;
          throw error;
        }
        let entries;
        try { entries = fs.readdirSync(directory); } catch { throw new Error(busy); }
        if (entries.length === 1) {
          const match = /^owner-([1-9]\d*)-[a-f0-9-]+$/.exec(entries[0]);
          const pid = match && Number(match[1]);
          if (!pid || !Number.isSafeInteger(pid) || pid > 2147483647) throw new Error(busy);
          if (!ownerIsGone(path.join(directory, entries[0]), pid)) throw new Error(busy);
          // The exact marker cannot match a new owner after another process reclaims it.
          try { fs.unlinkSync(path.join(directory, entries[0])); } catch {}
        } else if (entries.length !== 0) throw new Error(busy);
        try { fs.rmdirSync(directory); } catch {}
      }
    }
    throw new Error(busy);
  } finally { fs.rmSync(candidate, { recursive: true, force: true }); }
}
