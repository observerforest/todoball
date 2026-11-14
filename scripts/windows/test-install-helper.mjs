/** Isolated Windows acceptance only: the installer may stop ONLY fixture MCPs.
 * There is no forced cleanup or retry. A failure leaves evidence in the temp
 * directory; all ordinary shutdown uses EOF. Never point the fixture at an
 * installed app or personal data. Run only after the dedicated safety review.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

if (process.platform !== 'win32') throw Error('Windows-only isolated acceptance');
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--helper' || !path.isAbsolute(args[1])) throw Error('Use --helper <absolute bundled native MCP path>');
const source = args[1];
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'TodoBall 安装测试 '));
const clients = [];
const envBase = Object.fromEntries(Object.entries(process.env).filter(([key]) => !['HOME', 'USERPROFILE', 'TODOBALL_DIR', 'NODE_OPTIONS', 'NODE_PATH'].includes(key.toUpperCase())));
const wait = (promise, milliseconds, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error(message)), milliseconds);
  promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});
const executable = root => path.join(root, 'mcp', 'bin', 'win-x64', 'todoball-mcp.exe');
const backup = root => path.join(path.dirname(executable(root)), `.todoball-mcp-install-${randomUUID().replaceAll('-', '')}.bak`);
const exists = async file => fs.stat(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
async function installFixture(name) {
  const root = path.join(fixture, name); await fs.mkdir(path.dirname(executable(root)), { recursive: true });
  await fs.copyFile(source, executable(root)); return root;
}
async function dataFixture(name) {
  const home = path.join(fixture, name, 'Home'), data = path.join(fixture, name, 'Data');
  await fs.mkdir(home, { recursive: true }); await fs.mkdir(data, { recursive: true });
  return { home, data, env: { ...envBase, HOME: home, USERPROFILE: home, TODOBALL_DIR: data } };
}
function client(file, context) {
  const child = spawn(file, [], { cwd: fixture, env: context.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
  let sequence = 0, closed = false;
  const pending = new Map();
  const fail = error => { for (const request of pending.values()) request.reject(error); pending.clear(); };
  const exited = new Promise(resolve => {
    child.once('error', error => { closed = true; fail(error); resolve({ error: error.code }); });
    child.once('close', code => { closed = true; fail(Error('fixture exited')); resolve({ code }); });
  });
  child.stdin.on('error', fail); child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    try { const response = JSON.parse(line), request = pending.get(response.id); if (!request) return;
      pending.delete(response.id); if (response.error) request.reject(Error('fixture RPC error')); else request.resolve(response.result);
    } catch (error) { fail(error); }
  });
  const request = (method, params = {}) => {
    if (closed) return Promise.reject(Error('fixture already closed'));
    const id = ++sequence;
    const result = new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    return wait(result, 10_000, 'fixture RPC timeout');
  };
  const ready = request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'installer-fixture', version: '1' } }).then(() => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  });
  ready.catch(() => {}); // A restart racing the rename may legitimately fail.
  const value = { ready, request, exited, get closed() { return closed; },
    call: (name, arguments_ = {}) => request('tools/call', { name, arguments: arguments_ }),
    async close() { if (!closed) child.stdin.end(); await wait(exited, 5_000, 'fixture EOF shutdown timeout; kept for inspection'); lines.close(); },
  };
  clients.push(value); return value;
}
function prepare(root, destination) {
  const child = spawn(source, ['--prepare-install', root, destination], { cwd: fixture, env: envBase, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.resume();
  return wait(new Promise((resolve, reject) => { child.once('error', reject); child.once('close', code => resolve({ code, output: output.trim() })); }), 7_000, 'maintenance deadline exceeded; no cleanup kill');
}

let success = false;
try {
  const fresh = path.join(fixture, 'Not installed yet');
  assert.deepEqual(await prepare(fresh, backup(fresh)), { code: 0, output: 'not-installed' });
  assert.equal(await exists(fresh), false);

  const root = await installFixture('Installed app 中文');
  const unrelatedRoot = await installFixture('Other app 同名');
  const context = await dataFixture('Isolated storage');
  const first = client(executable(root), context), second = client(executable(root), context);
  const unrelated = client(executable(unrelatedRoot), await dataFixture('Unrelated storage'));
  await Promise.all([first.ready, second.ready, unrelated.ready]);
  assert.ok(!(await first.call('add_todo', { text: 'Synthetic retained item' })).isError);
  assert.ok(!(await first.call('write_protocol', { personal_notes: 'Synthetic installer fixture', expected_revision: null })).isError);
  // Bounded in-flight writes exercise interruption. Neither response success nor
  // a precise interrupted instruction is assumed: committed JSON must be whole.
  const inFlight = Array.from({ length: 32 }, (_, index) => first.call('add_todo', { text: `Synthetic pending ${index}` }).catch(() => null));
  const parked = backup(root);
  assert.deepEqual(await prepare(root, parked), { code: 0, output: 'prepared' });
  await Promise.all([wait(first.exited, 1_000, 'first target still alive'), wait(second.exited, 1_000, 'second target still alive'), ...inFlight]);
  assert.equal(await exists(executable(root)), false); assert.equal(await exists(parked), true);
  assert.equal((await unrelated.request('tools/list')).tools.length, 6);
  assert.ok(JSON.parse(await fs.readFile(path.join(context.data, 'todos.json'), 'utf8')).items.some(item => item.text === 'Synthetic retained item'));
  assert.equal(typeof JSON.parse(await fs.readFile(path.join(context.data, 'protocol.json'), 'utf8')), 'object');
  const reopenedOldPath = client(executable(root), context);
  assert.equal((await reopenedOldPath.exited).error, 'ENOENT');

  // Simulate the installer copying the new binary; dead-owner locks must recover.
  await fs.copyFile(source, executable(root));
  const replacement = client(executable(root), context); await replacement.ready;
  assert.ok(!(await replacement.call('add_todo', { text: 'Synthetic after install' })).isError);
  const protocol = (await replacement.call('read_protocol')).structuredContent;
  assert.ok(!(await replacement.call('write_protocol', { personal_notes: 'Synthetic after install', expected_revision: protocol.revision })).isError);

  // An existing backup or a path through a junction is rejected before stopping.
  const occupiedBackup = backup(root); await fs.writeFile(occupiedBackup, 'fixture backup');
  assert.deepEqual(await prepare(root, occupiedBackup), { code: 1, output: 'backup-exists' });
  assert.equal((await replacement.request('tools/list')).tools.length, 6);
  assert.equal(await fs.readFile(occupiedBackup, 'utf8'), 'fixture backup');
  const junction = path.join(fixture, 'Junction'); await fs.symlink(root, junction, 'junction');
  assert.deepEqual(await prepare(junction, backup(junction)), { code: 1, output: 'unsafe-path' });
  assert.equal((await replacement.request('tools/list')).tools.length, 6);
  await replacement.close();

  // A held file forces the exclusive park to fail; never fall back to a rename.
  const held = await fs.open(executable(root), 'r'), refusedBackup = backup(root);
  try { assert.deepEqual(await prepare(root, refusedBackup), { code: 1, output: 'rename-failed' }); }
  finally { await held.close(); }
  assert.equal(await exists(executable(root)), true); assert.equal(await exists(refusedBackup), false);

  // A single bounded relaunch races the snapshot. Either it is included and
  // stopped, or exclusive park fails before any application files are replaced.
  const racing = client(executable(root), context); await racing.ready;
  const raceBackup = backup(root), preparation = prepare(root, raceBackup);
  const restarted = client(executable(root), context);
  const result = await preparation;
  if (result.code === 0) {
    assert.equal(result.output, 'prepared');
    await wait(racing.exited, 1_000, 'race target survived'); await wait(restarted.exited, 1_000, 'restarted target survived park');
    assert.equal(await exists(executable(root)), false); assert.equal(await exists(raceBackup), true);
  } else {
    assert.equal(result.output, 'rename-failed');
    assert.equal(await exists(executable(root)), true); assert.equal(await exists(raceBackup), false);
  }
  assert.equal((await unrelated.request('tools/list')).tools.length, 6);
  success = true;
  console.log('Installer helper accepted: Unicode paths, two targets, unrelated same-name process, atomic JSON, lock recovery, backup collision, junction refusal, rename failure, bounded relaunch race.');
} finally {
  const closed = await Promise.allSettled(clients.map(item => item.close()));
  if (success && closed.every(result => result.status === 'fulfilled') && clients.every(item => item.closed)) await fs.rm(fixture, { recursive: true });
  else console.error(`Isolated installer evidence retained: ${fixture}`);
  if (closed.some(result => result.status === 'rejected')) throw Error('A fixture did not close through EOF; no forced cleanup was attempted.');
}
