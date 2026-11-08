import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Serialize local desktop/MCP writes using a nonempty, atomically published directory.
 * @param {string} directory Fixed per-user lock path, independent of the client's environment.
 * @returns {() => void} Release only this owner's marker. Dead owners are reclaimed; unknown/live processes stay locked.
 */
export function acquireProtocolLock(directory = path.join(os.homedir(), '.float-todo', 'locks', 'protocol')) {
  const parent = path.dirname(directory);
  fs.mkdirSync(parent, { recursive: true });
  const owner = `owner-${process.pid}-${randomUUID()}`;
  const candidate = path.join(parent, `.candidate-${owner}`);
  fs.mkdirSync(candidate);
  try {
    fs.writeFileSync(path.join(candidate, owner), '');
    for (let attempt = 0; attempt < 2; attempt++) {
      let existing;
      try { existing = fs.lstatSync(directory); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (existing && !existing.isDirectory()) throw new Error('protocol_busy');
      try {
        fs.renameSync(candidate, directory);
        return () => {
          try { fs.unlinkSync(path.join(directory, owner)); } catch {}
          try { fs.rmdirSync(directory); } catch {}
        };
      } catch (error) {
        if (!fs.existsSync(directory)) throw error;
        let entries;
        try { entries = fs.readdirSync(directory); } catch { throw new Error('protocol_busy'); }
        if (entries.length === 1) {
          const match = /^owner-([1-9]\d*)-[a-f0-9-]+$/.exec(entries[0]);
          const pid = match && Number(match[1]);
          if (!pid || !Number.isSafeInteger(pid) || pid > 2147483647) throw new Error('protocol_busy');
          try { process.kill(pid, 0); throw new Error('protocol_busy'); }
          catch (probe) { if (probe.code !== 'ESRCH') throw new Error('protocol_busy'); }
          // The exact marker cannot match a new owner after another process reclaims it.
          try { fs.unlinkSync(path.join(directory, entries[0])); } catch {}
        } else if (entries.length !== 0) throw new Error('protocol_busy');
        try { fs.rmdirSync(directory); } catch {}
      }
    }
    throw new Error('protocol_busy');
  } finally { fs.rmSync(candidate, { recursive: true, force: true }); }
}
