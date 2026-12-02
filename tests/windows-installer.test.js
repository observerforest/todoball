import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// Git's Windows checkout may use CRLF; section parsing is independent of it.
const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('notice publication is a separate metadata action with explicit committed-warning handling', () => {
  const hooks = read('src-tauri/windows/hooks.nsh');
  const post = hooks.split('!macro NSIS_HOOK_POSTINSTALL')[1];
  assert.match(post, /ExecWait.*--publish-install-notice/);
  assert.match(post, /\$0 = 2/);
  assert.ok(post.indexOf('--publish-install-notice') < post.indexOf('Delete "$TodoBallMcpBackup"'));
  assert.doesNotMatch(post, /FileWrite|CopyFiles|\$TodoBallWasUpgrade/);
});

test('Windows verifies the installer helper against isolated fixtures before packaging', () => {
  const workflow = read('.github/workflows/build.yml');
  const step = workflow.split('- name: Verify MCP installation maintenance with isolated fixtures')[1]?.split('\n      - ')[0];
  assert.ok(step, 'native file-lock behavior needs a Windows acceptance gate');
  assert.match(step, /if: runner.os == 'Windows'/);
  assert.match(step, /scripts\/windows\/test-install-helper\.mjs --helper/);
  assert.match(step, /scripts\/windows\/test-installer-hooks\.mjs --makensis/);
  assert.match(step, /if \(\$LASTEXITCODE -ne 0\)/);
  assert.ok(workflow.indexOf('Verify MCP installation maintenance with isolated fixtures') > workflow.indexOf('npm run prepare:bundle'));
  assert.ok(workflow.indexOf('Verify MCP installation maintenance with isolated fixtures') < workflow.indexOf('Build unsigned test installers'));
});

test('Windows installers quiesce their own MCP before copying any application file', () => {
  const config = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.equal(config.bundle.windows?.nsis?.installerHooks, 'windows/hooks.nsh');
  const template = read('src-tauri/' + config.bundle.windows.nsis.template);
  const section = template.split('Section Install\n')[1].split('SectionEnd')[0];
  assert.ok(section.indexOf('TODOBALL_WAIT_FOR_APP_EXIT') < section.indexOf('NSIS_HOOK_PREINSTALL'));
  assert.ok(section.indexOf('NSIS_HOOK_PREINSTALL') < section.indexOf('File "${MAINBINARYSRCPATH}"'));
  assert.equal((section.match(/TODOBALL_WAIT_FOR_APP_EXIT/g) ?? []).length, 1);
  assert.ok(section.indexOf('StrCpy $TodoBallCopyStarted 1') > section.indexOf('NSIS_HOOK_PREINSTALL'));
});
test('upgrades skip the destructive old-uninstaller path and installation holds a cross-session guard', () => {
  const source = read('src-tauri/windows/installer.nsi');
  const page = source.split('Function PageReinstall\n')[1].split('FunctionEnd')[0];
  assert.match(page, /\$R0 = 1\s+\$\{If\} \$WixMode <> 1\s+Abort/);
  const init = source.split('Function .onInit\n')[1].split('FunctionEnd')[0];
  assert.match(init, /^\s*!insertmacro TODOBALL_INSTALL_GUARD/);
  const hooks = read('src-tauri/windows/hooks.nsh');
  assert.match(hooks, /Global\\TodoBallInstaller/);
  assert.match(hooks, /ExecWait.*--prepare-install/);
  assert.doesNotMatch(hooks, /taskkill|\/F\b|powershell|Stop-Process/i);
});
test('installer checks backup evidence, restores only before copying, and publishes actual interruption metadata', () => {
  const hooks = read('src-tauri/windows/hooks.nsh');
  assert.match(hooks, /\$TodoBallCopyStarted = 0/);
  assert.match(hooks, /Rename "\$TodoBallMcpBackup" "\$TodoBallMcpTarget"/);
  assert.match(hooks, /IfFileExists "\$TodoBallMcpBackup"/);
  assert.match(hooks, /--publish-install-notice/);
  assert.doesNotMatch(hooks, /\$TodoBallWasUpgrade/);
  assert.match(hooks, /Function \.onInstFailed/);
  assert.match(hooks, /Delete "\$TodoBallMcpBackup"/);
  assert.doesNotMatch(hooks, /Delete\s+[^\r\n]*\*/);
});

test('the metadata publisher has no process-maintenance call path and consumes the shared bounded schema', () => {
  const dispatch = read('mcp/native/src/install/mod.rs');
  const publisher = read('mcp/native/src/install/windows_notice.rs');
  assert.ok(dispatch.indexOf('windows_notice::publish') < dispatch.indexOf('windows::run'));
  assert.match(dispatch, /Published::Warning\) => \(2,/);
  assert.doesNotMatch(publisher, /policy::prepare|TerminateProcess|CreateToolhelp32Snapshot|windows_parents::/);
  assert.match(publisher, /Notice::decode/);
  assert.match(publisher, /paths\.install_id\(\)/);
});

test('installer cannot ignore failed copies or delete the old MCP backup after an incomplete install', () => {
  const template = read('src-tauri/windows/installer.nsi');
  assert.match(template, /AllowSkipFiles off/);
  const copies = template.split('StrCpy $TodoBallCopyStarted 1')[1];
  assert.match(copies, /ClearErrors[\s\S]*File "\$\{MAINBINARYSRCPATH\}"/);
  assert.match(copies, /!insertmacro TODOBALL_VERIFY_COPY/);
  const hooks = read('src-tauri/windows/hooks.nsh');
  assert.match(hooks, /IfErrors todoball_copy_failed/);
  const post = hooks.split('!macro NSIS_HOOK_POSTINSTALL')[1];
  assert.match(post, /IfFileExists "\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"/);
  assert.match(post, /IfFileExists "\$TodoBallMcpTarget"/);
  assert.match(post, /Delete "\$TodoBallMcpBackup"\s+IfErrors todoball_backup_retained/);
});

test('install and uninstall check the exact app file before any application change; neither stops a process', () => {
  const template = read('src-tauri/windows/installer.nsi');
  const hooks = read('src-tauri/windows/hooks.nsh');
  const guard = hooks.split('!macro TODOBALL_WAIT_FOR_APP_EXIT executablePath\n')[1]?.split('!macroend')[0];
  assert.ok(guard, 'the installer needs a query-only alternative to forced Restart Manager shutdown');
  assert.doesNotMatch(template, /!insertmacro CheckIfAppIsRunning/);
  for (const [name, firstChange] of [['Install', 'NSIS_HOOK_PREINSTALL'], ['Uninstall', 'NSIS_HOOK_PREUNINSTALL']]) {
    const section = template.split('Section ' + name + '\n')[1].split('SectionEnd')[0];
    const check = section.indexOf('!insertmacro TODOBALL_WAIT_FOR_APP_EXIT');
    assert.ok(check >= 0 && check < section.indexOf(firstChange), name);
  }
  assert.match(guard, /RestartManager_RegisterFile \$R0 "\$\{executablePath\}"/);
  assert.equal(template.split('!insertmacro TODOBALL_WAIT_FOR_APP_EXIT "$INSTDIR\\${MAINBINARYNAME}.exe"').length - 1, 2);
  assert.match(guard, /RmGetList/);
  assert.match(guard, /RestartManager_EndSession/);
  assert.doesNotMatch(guard, /RmShutdown|RestartManager_Shutdown|RmForceShutdown|taskkill|TerminateProcess|ExecWait|FindProcess/i);
  assert.match(guard, /IfSilent todoball_exit_abort/);
  assert.match(guard, /\$PassiveMode == 1/);
  assert.match(guard, /\$UpdateMode == 1[\s\S]*?\$R1 < 5[\s\S]*?Sleep 1000/);
  assert.match(guard, /MB_RETRYCANCEL.*IDRETRY todoball_exit_check/);
  assert.match(guard, /SetErrorLevel [1-9]\d*\s+Quit/);
});

test('hand-off to a previously installed NSIS or WiX uninstaller verifies its own main executable first', () => {
  const page = read('src-tauri/windows/installer.nsi').split('Function PageLeaveReinstall\n')[1].split('FunctionEnd')[0];
  const handoff = page.split('reinst_uninstall:')[1];
  const guard = handoff.indexOf('!insertmacro TODOBALL_WAIT_FOR_APP_EXIT');
  assert.ok(guard >= 0 && guard < handoff.indexOf('ExecWait'));
  assert.match(handoff.slice(0, guard), /ReadRegStr \$4 HKLM "\$R6" "InstallLocation"/);
  assert.match(handoff.slice(0, guard), /ReadRegStr \$5 SHCTX "\$\{UNINSTKEY\}" "MainBinaryName"/);
  assert.match(handoff.slice(0, guard), /SetErrorLevel 2\s+Quit/);
});
