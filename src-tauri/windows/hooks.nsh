; Installation-only operations. Never terminate the agent client or another install.
!define TODOBALL_MCP_SOURCE "${__FILEDIR__}\..\resources\mcp\bin\win-x64\todoball-mcp.exe"
!define MUI_CUSTOMFUNCTION_ABORT TodoBallInstallAbort
${StrRep}

Var TodoBallInstallMutex
Var TodoBallMcpTarget
Var TodoBallMcpBackup
Var TodoBallHadMcp
Var TodoBallCopyStarted

!macro TODOBALL_INSTALL_GUARD
  ; The process owns this cross-session handle until exit, including failures.
  ; Serialize every TodoBall install, even if the directory selection changes.
  System::Call 'kernel32::SetLastError(i 0)'
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Global\TodoBallInstaller") p .r0 ?e'
  Pop $1
  StrCpy $TodoBallInstallMutex $0
  ${If} $0 = 0
  ${OrIf} $1 <> 0
    MessageBox MB_OK|MB_ICONSTOP "Another TodoBall installation is active, or its installation guard is unavailable. / 另一个 TodoBall 安装正在进行，或无法取得安装锁。" /SD IDOK
    Abort
  ${EndIf}
!macroend

; Query by the full executable path so another installation is never asked to exit.
; The running app owns saving and quitting. This installer only observes its file.
!macro TODOBALL_WAIT_FOR_APP_EXIT executablePath
  StrCpy $R1 0
  todoball_exit_check:
    IfFileExists "${executablePath}" 0 todoball_exit_ready
    !insertmacro RestartManager_StartSession $R0
    StrCmp $R0 "" todoball_exit_unknown
    !insertmacro RestartManager_RegisterFile $R0 "${executablePath}"
    ${If} $0 == 0
      System::Call 'RSTRTMGR::RmGetList(i R0, *i .r1, *i 0, p 0, *i .r3) i .r0'
    ${EndIf}
    !insertmacro RestartManager_EndSession $R0
    ${If} $0 == 0
    ${AndIf} $1 == 0
    ${AndIf} $3 == 0
      Goto todoball_exit_ready
    ${EndIf}
    ${If} $0 != ${ERROR_MORE_DATA}
      Goto todoball_exit_unknown
    ${EndIf}
    ; The app updater launches NSIS before its already-saved process exits.
    ${If} $UpdateMode == 1
    ${AndIf} $R1 < 5
      IntOp $R1 $R1 + 1
      Sleep 1000
      Goto todoball_exit_check
    ${EndIf}
    nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
    Pop $R0
    Goto todoball_exit_prompt
  todoball_exit_unknown:
    StrCpy $R0 "Could not check whether TodoBall has exited. / 无法确认 TodoBall 是否已退出。"
  todoball_exit_prompt:
    DetailPrint "$R0"
    IfSilent todoball_exit_abort
    ${If} $PassiveMode == 1
      Goto todoball_exit_abort
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$R0" IDRETRY todoball_exit_check
  todoball_exit_abort:
    SetErrorLevel 2
    Quit
  todoball_exit_ready:
!macroend

!macro TODOBALL_INSTALL_FUNCTIONS
Function TodoBallRecoverMcp
  ${If} $TodoBallMcpBackup == ""
    Return
  ${EndIf}
  IfFileExists "$TodoBallMcpBackup" 0 todoball_recovery_done
  ${If} $TodoBallCopyStarted = 0
    IfFileExists "$TodoBallMcpTarget" todoball_keep_backup 0
    ClearErrors
    Rename "$TodoBallMcpBackup" "$TodoBallMcpTarget"
    IfErrors todoball_keep_backup todoball_recovery_done
  ${EndIf}
  todoball_keep_backup:
    MessageBox MB_OK|MB_ICONEXCLAMATION "TodoBall installation did not finish. The previous MCP executable has been retained at:$\r$\n$TodoBallMcpBackup$\r$\n安装未完成，旧 MCP 程序已保留，请勿把当前安装视为完整版本。" /SD IDOK
  todoball_recovery_done:
FunctionEnd

Function TodoBallInstallAbort
  Call TodoBallRecoverMcp
FunctionEnd

Function .onInstFailed
  Call TodoBallRecoverMcp
FunctionEnd
!macroend

!macro NSIS_HOOK_PREINSTALL
  StrCpy $TodoBallCopyStarted 0
  StrCpy $TodoBallHadMcp 0
  StrCpy $TodoBallMcpTarget "$INSTDIR\mcp\bin\win-x64\todoball-mcp.exe"
  IfFileExists "$TodoBallMcpTarget" 0 +2
    StrCpy $TodoBallHadMcp 1
  System::Call 'ole32::CoCreateGuid(g .r0) i .r1'
  ${If} $1 <> 0
    Abort "Unable to prepare TodoBall installation."
  ${EndIf}
  ${StrRep} $0 $0 "{" ""
  ${StrRep} $0 $0 "}" ""
  ${StrRep} $0 $0 "-" ""
  StrCpy $TodoBallMcpBackup "$INSTDIR\mcp\bin\win-x64\.todoball-mcp-install-$0.bak"
  IfFileExists "$TodoBallMcpBackup" todoball_preflight_collision 0
  InitPluginsDir
  File "/oname=$PLUGINSDIR\todoball-install-helper.exe" "${TODOBALL_MCP_SOURCE}"
  ClearErrors
  ExecWait '"$PLUGINSDIR\todoball-install-helper.exe" --prepare-install "$INSTDIR" "$TodoBallMcpBackup"' $0
  ${If} ${Errors}
  ${OrIf} $0 <> 0
    Goto todoball_preflight_failed
  ${EndIf}
  ; Check actual file state as well as the helper's exit status.
  IfFileExists "$TodoBallMcpTarget" todoball_preflight_failed 0
  ${If} $TodoBallHadMcp = 1
    IfFileExists "$TodoBallMcpBackup" todoball_preflight_done todoball_preflight_failed
  ${Else}
    IfFileExists "$TodoBallMcpBackup" todoball_preflight_failed todoball_preflight_done
  ${EndIf}
  todoball_preflight_failed:
    Call TodoBallRecoverMcp
    Abort "Could not finish MCP preparation. No new application files were copied; affected Agent clients may need restarting. / MCP 准备未完成，尚未覆盖应用文件；受影响的 Agent 客户端可能需要重启。"
  todoball_preflight_collision:
    StrCpy $TodoBallMcpBackup ""
    Abort "Unable to reserve a TodoBall installation backup."
  todoball_preflight_done:
!macroend

!macro TODOBALL_VERIFY_COPY
  IfErrors todoball_copy_failed
  IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 todoball_copy_failed
  IfFileExists "$TodoBallMcpTarget" todoball_copy_done 0
  todoball_copy_failed:
    Abort "TodoBall files could not be copied completely. The old MCP backup has been retained. / 应用文件未完整复制，旧 MCP 备份已保留。"
  todoball_copy_done:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" 0 todoball_notice_failed
  IfFileExists "$TodoBallMcpTarget" 0 todoball_notice_failed
  ; The metadata-only publisher validates this event and atomically replaces the
  ; marker. JSON never passes through NSIS's bounded string buffers.
  ClearErrors
  ExecWait '"$PLUGINSDIR\todoball-install-helper.exe" --publish-install-notice "$INSTDIR" "$TodoBallMcpBackup"' $0
  ${If} ${Errors}
    Goto todoball_notice_failed
  ${EndIf}
  ${If} $0 = 2
    Goto todoball_notice_warning
  ${ElseIf} $0 <> 0
    Goto todoball_notice_failed
  ${EndIf}
  ${If} $TodoBallMcpBackup != ""
    ClearErrors
    Delete "$TodoBallMcpBackup"
    IfErrors todoball_backup_retained
  ${EndIf}
  Goto todoball_install_done
  todoball_notice_failed:
    Abort "TodoBall files were copied, but update setup could not be verified. The MCP backup is retained; affected Agent clients may need restarting. / 文件已复制，但更新设置未能核验。MCP 备份已保留；受影响的 Agent 客户端可能需要重启。"
  todoball_notice_warning:
    MessageBox MB_OK|MB_ICONEXCLAMATION "TodoBall was installed and its connection report was published, but final checks did not finish. The MCP backup is retained. / 安装已完成，连接报告已发布，但最终检查未全部完成。MCP 备份已保留。" /SD IDOK
    Goto todoball_install_done
  todoball_backup_retained:
    MessageBox MB_OK|MB_ICONEXCLAMATION "TodoBall was installed, but its old MCP backup could not be removed:$\r$\n$TodoBallMcpBackup$\r$\n安装已完成，但旧 MCP 备份未能清理。" /SD IDOK
  todoball_install_done:
!macroend
