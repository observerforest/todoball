/** Compile and exercise the production NSIS hooks only inside owned fixtures.
 * No registry, shortcuts, elevation, application launch or external install path.
 * --compile-only generates installers but never executes them (also on macOS).
 * Actual Windows execution requires the independent installer safety review.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), compileOnly = args.at(-1) === '--compile-only';
if (compileOnly) args.pop();
if (args.length !== 4 || args[0] !== '--makensis' || args[2] !== '--helper' || !path.isAbsolute(args[1]) || !path.isAbsolute(args[3])) throw Error('Use --makensis <absolute compiler> --helper <absolute native MCP> [--compile-only]');
if (!compileOnly && process.platform !== 'win32') throw Error('Installer execution is Windows-only');
const compiler = args[1], helper = args[3];
const hooks = fileURLToPath(new URL('../../src-tauri/windows/hooks.nsh', import.meta.url));
const hooksText = (await fs.readFile(hooks, 'utf8')).replaceAll('\r\n', '\n');
const version = JSON.parse(await fs.readFile(new URL('../../package.json', import.meta.url), 'utf8')).version;
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'TodoBall NSIS 中文 '));
const sourceBytes = await fs.readFile(helper), newMain = 'Synthetic new TodoBall main', oldMain = 'Synthetic previous TodoBall main';
const clients = [];
const cases = [
  { name: 'upgrade', existing: true, mode: 'success' },
  { name: 'fresh', existing: false, mode: 'success' },
  { name: 'upgrade-without-client', existing: true, client: false, mode: 'success' },
  { name: 'publish-warning', existing: true, mode: 'publish-warning' },
  { name: 'publish-refused', existing: true, mode: 'publish-refused' },
  { name: 'publish-unknown', existing: true, mode: 'publish-unknown' },
  { name: 'cancel-before-copy', existing: true, mode: 'cancel' },
  { name: 'abort-after-copy', existing: true, mode: 'abort' },
  { name: 'copy-failure', existing: true, mode: 'copy-failure' },
];
const quote = value => `"${value.replaceAll('$', '$$').replaceAll('"', '$\\"')}"`;
const wait = (promise, milliseconds, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error(message)), milliseconds);
  promise.then(result => { clearTimeout(timer); resolve(result); }, error => { clearTimeout(timer); reject(error); });
});
const exists = async file => fs.stat(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
const envBase = Object.fromEntries(Object.entries(process.env).filter(([key]) => !['HOME', 'USERPROFILE', 'TODOBALL_DIR', 'NODE_OPTIONS', 'NODE_PATH'].includes(key.toUpperCase())));
function command(executable, arguments_, timeout) {
  const child = spawn(executable, arguments_, { shell: false, windowsHide: true, cwd: temporary, env: envBase, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-32_000); });
  return wait(new Promise((resolve, reject) => { child.once('error', reject); child.once('close', code => resolve({ code, output })); }), timeout, 'fixture command timed out; no forced cleanup');
}
function definition({ root, output, mode, fakeMain, includedHooks = hooks }) {
  const lines = [
    'Unicode true', 'AllowSkipFiles off', 'RequestExecutionLevel user', 'SilentInstall silent', 'AutoCloseWindow true',
    '!include "MUI2.nsh"', '!include "LogicLib.nsh"', '!include "StrFunc.nsh"',
    '!define MAINBINARYNAME "todoball"', `!define VERSION "${version}"`,
    `!include ${quote(includedHooks)}`,
    // The real hook implementation is included unchanged. Only its embedded
    // executable input is redirected to the exact CI-built helper being tested.
    '!undef TODOBALL_MCP_SOURCE', `!define TODOBALL_MCP_SOURCE ${quote(helper)}`,
    '!insertmacro TODOBALL_INSTALL_FUNCTIONS', 'Name "TodoBall isolated installer acceptance"',
    `OutFile ${quote(output)}`, `InstallDir ${quote(root)}`,
    'Function .onInit', `  StrCpy $INSTDIR ${quote(root)}`, '  !insertmacro TODOBALL_INSTALL_GUARD', 'FunctionEnd',
    'Section "Fixture"', '  SetOutPath "$INSTDIR"',
  ];
  if (mode === 'hold-guard') {
    lines.push('  FileOpen $0 "$INSTDIR\\mutex-held.txt" w', '  FileWrite $0 "ready"', '  FileClose $0',
      '  Sleep 8000', '  SetErrorLevel 44', '  Quit', 'SectionEnd');
    return '\uFEFF' + lines.join('\n') + '\n';
  }
  lines.push('  !insertmacro NSIS_HOOK_PREINSTALL');
  if (mode === 'cancel') lines.push('  Call TodoBallInstallAbort', '  SetErrorLevel 42', '  Quit');
  lines.push('  StrCpy $TodoBallCopyStarted 1', '  SetOutPath "$INSTDIR"', '  ClearErrors',
    `  File /oname=todoball.exe ${quote(fakeMain)}`,
    '  SetOutPath "$INSTDIR\\mcp\\bin\\win-x64"', '  File /oname=todoball-mcp.exe "${TODOBALL_MCP_SOURCE}"');
  if (mode === 'abort') lines.push('  SetErrorLevel 43', '  Abort "Synthetic post-copy abort"');
  if (mode === 'copy-failure') lines.push('  CreateDirectory "$INSTDIR\\copy-blocker"',
    // Existing directory is an unwriteable file destination; silent installation
    // must abort, never skip it and claim success. Both new executables exist.
    `  File "/oname=$INSTDIR\\copy-blocker" ${quote(fakeMain)}`);
  lines.push('  !insertmacro TODOBALL_VERIFY_COPY', '  !insertmacro NSIS_HOOK_POSTINSTALL',
    '  FileOpen $0 "$INSTDIR\\fixture-complete.txt" w', '  FileWrite $0 "complete"', '  FileClose $0', 'SectionEnd');
  return '\uFEFF' + lines.join('\n') + '\n';
}

/** Inject only a publisher result into an otherwise identical hook fixture.
 * @param {string} mode Fixture outcome to exercise after real metadata publication, or before it.
 * @returns {Promise<string>} Original hooks or an owned temporary fault-injection copy.
 */
async function fixtureHooks(mode) {
  if (!mode.startsWith('publish-')) return hooks;
  const pattern = /^.*ExecWait[^\r\n]*--publish-install-notice[^\r\n]*$/m;
  assert.equal((hooksText.match(/--publish-install-notice/g) ?? []).length, 1);
  const injected = mode === 'publish-refused' ? '  StrCpy $0 1' : `$&\n  StrCpy $0 ${mode === 'publish-warning' ? 2 : 99}`;
  const file = path.join(temporary, `${mode}-hooks.nsh`);
  await fs.writeFile(file, hooksText.replace(pattern, injected));
  return file;
}
async function fixtureClient(executable, home, data) {
  await fs.mkdir(home, { recursive: true }); await fs.mkdir(data, { recursive: true });
  const child = spawn(executable, [], { cwd: temporary, env: { ...envBase, HOME: home, USERPROFILE: home, TODOBALL_DIR: data }, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let closed = false, buffer = '', readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const exited = new Promise(resolve => {
    child.once('error', error => { closed = true; readyReject(error); resolve({ error: error.code }); });
    child.once('close', code => { closed = true; readyReject(Error('fixture exited before initialize')); resolve({ code }); });
  });
  child.stdin.on('error', readyReject); child.stderr.resume();
  child.stdout.on('data', chunk => {
    buffer += chunk; let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      try { const reply = JSON.parse(line); if (reply.id === 1) {
        if (reply.result?.serverInfo?.name !== 'todoball') throw Error('fixture initialization did not identify TodoBall MCP');
        readyResolve();
      } } catch (error) { readyReject(error); }
    }
  });
  const control = { exited, get closed() { return closed; }, async close() { if (!closed) child.stdin.end(); await wait(exited, 5_000, 'fixture EOF shutdown timed out; evidence kept'); } };
  clients.push(control);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'nsis-fixture', version: '1' } } }) + '\n');
  await wait(ready, 10_000, 'fixture initialization timed out');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  return control;
}

// Compile only the main-app guard (no install, uninstall, registry or file-copy commands).
// Substitute the localization plugin in this standalone probe, retaining every control-flow instruction.
async function checkMainExit() {
  const root = path.join(temporary, '退出检查', 'own install');
  const sibling = path.join(temporary, '退出检查', 'other install');
  const translated = '    nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"';
  assert.ok(hooksText.includes(translated));
  const fixtureHooks = path.join(temporary, 'quit-hooks.nsh');
  await fs.writeFile(fixtureHooks, hooksText.replace(translated, '    Push "Close the fixture then retry."'));
  const probes = [];
  for (const [index, directory] of [root, sibling].entries()) {
    const source = path.join(temporary, `quit-${index}.nsi`), output = path.join(temporary, `quit-${index}.exe`);
    await fs.writeFile(source, '\uFEFF' + [
      'Unicode true', 'RequestExecutionLevel user', 'SilentInstall silent', 'Name "Query-only fixture"',
      '!include "LogicLib.nsh"', '!include "StrFunc.nsh"', '!include "Win\\RestartManager.nsh"',
      '!define ERROR_MORE_DATA 234', '!define MAINBINARYNAME "todoball"', 'Var PassiveMode', 'Var UpdateMode',
      `!include ${quote(fixtureHooks)}`, `OutFile ${quote(output)}`, 'Section',
      `  StrCpy $INSTDIR ${quote(directory)}`, '  !insertmacro TODOBALL_WAIT_FOR_APP_EXIT "$INSTDIR\\${MAINBINARYNAME}.exe"', '  SetErrorLevel 0', 'SectionEnd',
    ].join('\n'));
    const compiled = await command(compiler, [process.platform === 'win32' ? '/V2' : '-V2', source], 60_000);
    assert.equal(compiled.code, 0, compiled.output);
    probes.push(output);
    if (!compileOnly) {
      await fs.mkdir(directory, { recursive: true });
      await fs.copyFile(helper, path.join(directory, 'todoball.exe'));
    }
  }
  if (compileOnly) return;
  const main = await fixtureClient(path.join(root, 'todoball.exe'), path.join(root, 'home'), path.join(root, 'data'));
  assert.equal((await command(probes[0], ['/S'], 15_000)).code, 2, 'busy app must prevent setup');
  assert.equal(main.closed, false, 'a busy app must stay alive');
  assert.equal((await command(probes[1], ['/S'], 15_000)).code, 0, 'a same-named executable elsewhere must not block setup');
  await main.close(); // EOF lets the fixture finish its own work and exit.
  assert.equal((await command(probes[0], ['/S'], 15_000)).code, 0, 'setup may proceed after a normal exit');
}

let success = false;
try {
  await checkMainExit();
  const fakeMain = path.join(temporary, 'new-main.txt'); await fs.writeFile(fakeMain, newMain);
  for (const scenario of cases) {
    const root = path.join(temporary, scenario.name, '安装目录'), bin = path.join(root, 'mcp', 'bin', 'win-x64');
    const target = path.join(bin, 'todoball-mcp.exe'), marker = path.join(root, 'mcp', 'reconnect-notice.json');
    if (scenario.existing) { await fs.mkdir(bin, { recursive: true }); await fs.writeFile(path.join(root, 'todoball.exe'), oldMain); await fs.copyFile(helper, target); }
    const source = path.join(temporary, `${scenario.name}.nsi`), output = path.join(temporary, `${scenario.name}.exe`);
    const includedHooks = await fixtureHooks(scenario.mode);
    await fs.writeFile(source, definition({ root, output, mode: scenario.mode, fakeMain, includedHooks }));
    const compiled = await command(compiler, [process.platform === 'win32' ? '/V2' : '-V2', source], 60_000);
    assert.equal(compiled.code, 0, compiled.output);
    if (compileOnly) continue;
    const client = scenario.existing && scenario.client !== false ? await fixtureClient(target, path.join(temporary, scenario.name, 'Home'), path.join(temporary, scenario.name, 'Data')) : null;
    if (scenario.client === false) await fs.writeFile(marker, JSON.stringify({ version, installId: 'f'.repeat(32), terminatedCount: 1, parentNames: ['SyntheticPrevious.exe'] }));
    const result = await command(output, ['/S'], 20_000);
    if (client) await wait(client.exited, 1_000, 'fixture MCP survived preinstall');
    const backups = (await fs.readdir(bin)).filter(name => /^\.todoball-mcp-install-[0-9a-f]{32}\.bak$/i.test(name));
    const completed = await exists(path.join(root, 'fixture-complete.txt'));
    if (scenario.mode === 'success' || scenario.mode === 'publish-warning') {
      assert.equal(result.code, 0, result.output); assert.equal(completed, true);
      assert.equal(backups.length, scenario.mode === 'publish-warning' ? 1 : 0);
      assert.deepEqual(await fs.readFile(target), sourceBytes); assert.equal(await fs.readFile(path.join(root, 'todoball.exe'), 'utf8'), newMain);
      const notice = JSON.parse(await fs.readFile(marker, 'utf8'));
      assert.equal(notice.version, version); assert.match(notice.installId, /^[a-f0-9]{32}$/);
      assert.equal(notice.terminatedCount, client ? 1 : 0);
      assert.deepEqual(notice.parentNames.map(name => name?.toLowerCase()), client ? [path.basename(process.execPath).toLowerCase()] : []);
      if (scenario.client === false) assert.notEqual(notice.installId, 'f'.repeat(32));
    } else {
      assert.notEqual(result.code, 0, result.output); assert.equal(completed, false);
      assert.equal(await exists(marker), scenario.mode === 'publish-unknown', 'unknown exit must not imply publication did not happen');
      if (scenario.mode === 'cancel') {
        assert.equal(result.code, 42); assert.deepEqual(backups, []); assert.deepEqual(await fs.readFile(target), sourceBytes);
        assert.equal(await fs.readFile(path.join(root, 'todoball.exe'), 'utf8'), oldMain);
      } else {
        assert.equal(backups.length, 1); assert.deepEqual(await fs.readFile(path.join(bin, backups[0])), sourceBytes);
        assert.equal(await fs.readFile(path.join(root, 'todoball.exe'), 'utf8'), newMain);
        if (scenario.mode === 'copy-failure') assert.equal((await fs.stat(path.join(root, 'copy-blocker'))).isDirectory(), true);
      }
    }
    console.log(`NSIS hook fixture passed: ${scenario.name}`);
  }
  const guarded = [];
  for (const [name, mode] of [['mutex-holder', 'hold-guard'], ['mutex-challenger', 'success']]) {
    const root = path.join(temporary, name, '安装目录'), output = path.join(temporary, `${name}.exe`), source = path.join(temporary, `${name}.nsi`);
    await fs.writeFile(source, definition({ root, output, mode, fakeMain }));
    const compiled = await command(compiler, [process.platform === 'win32' ? '/V2' : '-V2', source], 60_000);
    assert.equal(compiled.code, 0, compiled.output); guarded.push({ root, output });
  }
  if (!compileOnly) {
    const holder = command(guarded[0].output, ['/S'], 15_000); holder.catch(() => {});
    const ready = path.join(guarded[0].root, 'mutex-held.txt');
    for (let attempt = 0; attempt < 100 && !await exists(ready); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(await exists(ready), true, 'guard-holder did not become ready within five seconds');
    const rejected = await command(guarded[1].output, ['/S'], 10_000);
    assert.notEqual(rejected.code, 0, rejected.output);
    assert.equal(await exists(guarded[1].root), false, 'second installer changed files while the first held the guard');
    assert.equal((await holder).code, 44);
    console.log('NSIS hook fixture passed: concurrent installer rejected before preinstall');
  }
  success = true;
  console.log(compileOnly ? `${cases.length + 4} hook fixtures compiled; no installer or MCP process executed.` : `NSIS hooks accepted in ${cases.length} installation fixtures plus the app-exit and two-process mutex cases; warning/refusal/unknown exits use explicit result fault injection.`);
} finally {
  const shutdown = await Promise.allSettled(clients.map(client => client.close()));
  if (success && shutdown.every(result => result.status === 'fulfilled') && clients.every(client => client.closed)) await fs.rm(temporary, { recursive: true });
  else console.error(`NSIS acceptance evidence retained: ${temporary}`);
  if (shutdown.some(result => result.status === 'rejected')) throw Error('Fixture did not close through EOF; no forced cleanup attempted.');
}
