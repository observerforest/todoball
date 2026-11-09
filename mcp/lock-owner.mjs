import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

/**
 * Read a process birth time, distinguishing a missing PID from a failed query.
 * @param {number} pid Positive platform process identifier.
 * @returns {{state: 'running', startedAt: number}|{state: 'exited'|'unknown'}} Process identity; failures never prove an owner stale.
 */
function processIdentity(pid) {
  if (process.platform === 'win32') {
    const script = `try { $p = [System.Diagnostics.Process]::GetProcessById(${pid}); [Console]::Write($p.StartTime.ToUniversalTime().ToFileTimeUtc()); exit 0 } catch [System.ArgumentException] { exit 3 } catch { exit 2 }`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (result.status === 3) return { state: 'exited' };
    if (result.status === 0 && !result.stderr && /^\d+$/.test(result.stdout.trim())) {
      const startedAt = Number((BigInt(result.stdout.trim()) - 116444736000000000n) / 10000n);
      if (Number.isSafeInteger(startedAt) && startedAt >= 0) return { state: 'running', startedAt };
    }
    return { state: 'unknown' };
  }
  const result = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], {
    encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout: 1000,
  });
  if (result.status === 1 && !result.stdout && !result.stderr) return { state: 'exited' };
  if (result.status === 0 && !result.stderr) {
    const startedAt = Date.parse(`${result.stdout.trim()} UTC`);
    if (Number.isSafeInteger(startedAt) && startedAt >= 0) return { state: 'running', startedAt };
  }
  return { state: 'unknown' };
}

let ownIdentity;
/**
 * Encode the current process identity in the format shared with the Rust app.
 * @returns {string} A small JSON marker; unknown birth time fails closed on PID reuse.
 */
export function ownerMetadata() {
  ownIdentity ??= processIdentity(process.pid);
  return JSON.stringify({ version: 1, startedAt: ownIdentity.state === 'running' ? ownIdentity.startedAt : null });
}

/**
 * Prove the marker's original process has exited or its PID has been reused.
 * @param {string} marker Path to the unique owner marker inside the lock directory.
 * @param {number} pid Validated process identifier from the marker filename.
 * @returns {boolean} False for live owners, malformed markers, symlinks and unknown process state.
 */
export function ownerIsGone(marker, pid) {
  let stat, raw;
  try {
    stat = fs.lstatSync(marker);
    if (!stat.isFile() || stat.size > 1024) return false;
    raw = fs.readFileSync(marker, 'utf8');
  } catch { return false; }
  const identity = processIdentity(pid);
  if (identity.state === 'exited') return true;
  if (identity.state !== 'running') return false;
  if (raw === '') {
    // Legacy files had no identity. A newer process birth is proof of PID reuse;
    // an old lock alone is not. Some filesystems cannot supply a birth time.
    return stat.birthtimeMs > 0 && identity.startedAt > stat.birthtimeMs + 1000;
  }
  try {
    const saved = JSON.parse(raw);
    return saved.version === 1 && Number.isSafeInteger(saved.startedAt)
      && saved.startedAt >= 0 && saved.startedAt !== identity.startedAt;
  } catch { return false; }
}
