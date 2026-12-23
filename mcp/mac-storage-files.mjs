// macOS storage metadata, local lock and create-only publication shared by
// the source marker and pending additions. Do not resolve linked descendants.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { acquireTaskLock } from './protocol-lock.mjs';

export function unavailable() {
  throw new Error('无法确认清单位置或文件，请先打开 Mac 上的 TodoBall 检查。');
}

const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;

function owned(file) {
  const info = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (info && (info.uid !== BigInt(process.geteuid()) || (info.mode & 0o022n))) unavailable();
  return info;
}

export function directory(home, dir) {
  if (!path.isAbsolute(home)) unavailable();
  let current = home, info = owned(home);
  if (!info?.isDirectory()) unavailable();
  if (home === dir) return info;
  for (const part of path.relative(home, dir).split(path.sep)) {
    if (part === '..' || part === '.' || !part) unavailable();
    current = path.join(current, part);
    info = owned(current);
    if (!info) return undefined;
    if (!info.isDirectory()) unavailable();
  }
  return info;
}

export function ensure(home, dir) {
  if (!directory(home, path.dirname(dir))) unavailable();
  try { fs.mkdirSync(dir, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return directory(home, dir) ?? unavailable();
}

export function regular(file) {
  const info = owned(file);
  if (info && (!info.isFile() || info.nlink !== 1n)) unavailable();
  return info;
}

// Node's Stats omits st_flags. Read the flags and identity together, without
// opening an iCloud placeholder or asking the provider to fetch its contents.
export function dataless(entries) {
  const rows = execFileSync('/usr/bin/stat', ['-f', '%d:%i:%f', ...entries.map(([file]) => file)], {
    timeout: 1000, killSignal: 'SIGTERM', maxBuffer: 1024, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8',
  }).trim().split('\n');
  if (rows.length !== entries.length) unavailable();
  let found = false;
  for (const [index, [, info]] of entries.entries()) {
    const fields = rows[index].split(':');
    if (fields.length !== 3 || fields[0] !== String(info.dev) || fields[1] !== String(info.ino)
        || !/^[0-9]+$/.test(fields[2])) unavailable();
    if ((BigInt(fields[2]) & 0x40000000n) !== 0n) found = true;
  }
  return found;
}

export function readLocal(file, limit, privateOnly = false) {
  const info = regular(file);
  if (!info) return undefined;
  if (info.size > BigInt(limit) || (privateOnly && (info.mode & 0o077n))) unavailable();
  const fd = fs.openSync(file, fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK | fs.constants.O_RDONLY);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!same(opened, info) || !opened.isFile() || opened.nlink !== 1n || opened.mode !== info.mode) unavailable();
    const bytes = Buffer.alloc(Number(info.size) + 1);
    const count = fs.readSync(fd, bytes);
    const current = regular(file);
    if (BigInt(count) !== info.size || !same(current, info) || current.size !== info.size || current.mode !== info.mode) unavailable();
    return bytes.subarray(0, count);
  } finally { fs.closeSync(fd); }
}

export function withTaskLock(home, action) {
  ensure(home, path.join(home, '.todoball'));
  const root = path.join(home, '.todoball/locks');
  ensure(home, root);
  const release = acquireTaskLock(path.join(root, 'tasks'));
  try { return action(); } finally { release(); }
}

// The link operation publishes complete bytes without ever replacing an existing
// entry. If the volume cannot guarantee this operation, leave the request failed.
export function publish(home, file, bytes) {
  const parent = path.dirname(file), before = directory(home, parent);
  if (!before) unavailable();
  const temp = path.join(parent, '.' + path.basename(file) + '.' + randomUUID() + '.tmp');
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    const info = fs.fstatSync(fd, { bigint: true });
    const stillOurs = () => same(before, directory(home, parent)) && same(info, owned(temp));
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
      if (!stillOurs() || !same(info, regular(temp))) unavailable();
      fs.linkSync(temp, file);
    } finally {
      if (stillOurs()) fs.unlinkSync(temp);
    }
    if (!same(before, directory(home, parent)) || !same(info, regular(file))
        || !readLocal(file, bytes.length, true)?.equals(bytes)) unavailable();
  } finally { fs.closeSync(fd); }
}
