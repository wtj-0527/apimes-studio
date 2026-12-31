; electron-builder accepts one nsis.include; keep every customInstall/customUnInstall hook here.

!include "${__FILEDIR__}\apimes-progress.nsh"
!include "${__FILEDIR__}\orca-process-check.nsh"
!include "${__FILEDIR__}\orca-user-path-cleanup.nsh"
!include "${__FILEDIR__}\orca-other-install-check.nsh"
!include "${__FILEDIR__}\orca-daemon-host-stop.nsh"
!include "${__FILEDIR__}\orca-app-data-delete.nsh"

!ifndef BUILD_UNINSTALLER
  Var /GLOBAL orcaPreviousDisplayVersion

  ; Capture the installed DisplayVersion before uninstallOldVersion removes the key so a bridge
  ; build can detect first launch right after updating from a pre-bridge release (< 1.4.307).
  !macro customInit
    !insertmacro apimesInitProgress
    StrCpy $orcaPreviousDisplayVersion ""
    ReadRegStr $orcaPreviousDisplayVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${if} $orcaPreviousDisplayVersion == ""
        ReadRegStr $orcaPreviousDisplayVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" "DisplayVersion"
      ${endIf}
    !endif
    ${if} $orcaPreviousDisplayVersion == ""
    ${andIf} $installMode == "all"
      ReadRegStr $orcaPreviousDisplayVersion HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
      !ifdef UNINSTALL_REGISTRY_KEY_2
        ${if} $orcaPreviousDisplayVersion == ""
          ReadRegStr $orcaPreviousDisplayVersion HKCU "${UNINSTALL_REGISTRY_KEY_2}" "DisplayVersion"
        ${endIf}
      !endif
    ${endIf}
    ClearErrors
  !macroend
!endif

; #10138/#23225: electron-builder’s APP_ASSOCIATE overwrites the extension’s default without backup,
; and APP_UNASSOCIATE never restores it. Register only additive ProgID/OpenWithProgids/SupportedTypes
; entries; never write the extension’s default handler. Sync extensions with isOsOpenedDocumentName().
!define MARKDOWN_PROGID "APIMesStudio.Markdown"
!define TABULAR_PROGID "APIMesStudio.Tabular"

!macro APIMES_STUDIO_REGISTER_DOCUMENT_OPEN_WITH EXT PROGID
  WriteRegNone SHELL_CONTEXT "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" "${EXT}" ""
!macroend

!macro APIMES_STUDIO_UNREGISTER_DOCUMENT_OPEN_WITH EXT PROGID
  DeleteRegValue SHELL_CONTEXT "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" "${EXT}"
!macroend

!macro APIMES_STUDIO_REGISTER_DOCUMENT_PROGID PROGID NAME
  WriteRegStr SHELL_CONTEXT "Software\Classes\${PROGID}" "" "${NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${PROGID}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${PROGID}\shell\open" "" "Open with ${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${PROGID}\shell\open\command" "" '"$appExe" "%1"'
!macroend

; keepShortcuts leaves the first install's .lnk untouched on update. If the shell resolved it while the
; old uninstaller had moved APIMes Studio.exe to $PLUGINSDIR\old-install, link tracking retargeted it there.
; Rewrite only a shortcut whose stored target is that moved copy, with the same args and AUMI as
; electron-builder's addStartMenuLink/addDesktopLink, so pins, taskbar grouping and any user
; customization (args, icon, hotkey, working dir) on a healthy shortcut are kept.
!macro APIMES_STUDIO_REWRITE_SHORTCUT LINK
  CreateShortCut "${LINK}" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
  ClearErrors
  WinShell::SetLnkAUMI "${LINK}" "${APP_ID}"
!macroend

!define APIMES_STUDIO_CLSID_SHELL_LINK "{00021401-0000-0000-C000-000000000046}"
!define APIMES_STUDIO_IID_SHELL_LINK_W "{000214F9-0000-0000-C000-000000000046}"
!define APIMES_STUDIO_IID_PERSIST_FILE "{0000010b-0000-0000-C000-000000000046}"

; OUT: the link's stored target path (read without resolving), or "" if it can't be read.
!macro APIMES_STUDIO_READ_SHORTCUT_TARGET LINK OUT
  StrCpy ${OUT} ""
  System::Call 'ole32::CoCreateInstance(g "${APIMES_STUDIO_CLSID_SHELL_LINK}", p 0, i 1, g "${APIMES_STUDIO_IID_SHELL_LINK_W}", *p .R1) i .R0'
  ${if} $R0 == 0
    System::Call '$R1->0(g "${APIMES_STUDIO_IID_PERSIST_FILE}", *p .R2) i .R0'
    ${if} $R0 == 0
      ; IPersistFile::Load, then IShellLinkW::GetPath.
      System::Call '$R2->5(w "${LINK}", i 0) i .R0'
      ${if} $R0 == 0
        System::Call '$R1->3(w .R3, i ${NSIS_MAX_STRLEN}, p 0, i 0) i .R0'
        ${if} $R0 == 0
          StrCpy ${OUT} $R3
        ${endIf}
      ${endIf}
      System::Call '$R2->2()'
    ${endIf}
    System::Call '$R1->2()'
  ${endIf}
!macroend

; A shortcut that starts another install (the taskbar pin is shared by per-user and per-machine
; installs), this install, or an unreadable target is left alone.
!macro APIMES_STUDIO_REPAIR_MOVED_SHORTCUT LINK
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrCpy $R5 "${LINK}"
  ${if} ${FileExists} $R5
    !insertmacro APIMES_STUDIO_READ_SHORTCUT_TARGET $R5 $R4
    StrCpy $R1 "\old-install\${APP_EXECUTABLE_FILENAME}"
    StrLen $R2 $R1
    IntOp $R2 0 - $R2
    StrCpy $R0 $R4 "" $R2
    ${if} $R0 == $R1
      !insertmacro APIMES_STUDIO_REWRITE_SHORTCUT $R5
    ${endIf}
  ${endIf}
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

; A failed rename must leave the old link usable and never assign our AUMI to another app.
!macro APIMES_INSTALL_SHORTCUT NEW DIR
  StrCpy $R6 "${DIR}\${PRODUCT_FILENAME}.lnk"
  !insertmacro APIMES_STUDIO_REPAIR_MOVED_SHORTCUT $R6
  !insertmacro APIMES_STUDIO_REPAIR_MOVED_SHORTCUT ${NEW}
  !insertmacro APIMES_STUDIO_READ_SHORTCUT_TARGET $R6 $R4
  StrCpy $R7 $R4
  ${if} ${FileExists} "${NEW}"
    !insertmacro APIMES_STUDIO_READ_SHORTCUT_TARGET ${NEW} $R4
    ${if} $R4 == $appExe
      ${if} $R7 == $appExe
        Delete "$R6"
      ${endIf}
    ${else}
      StrCpy ${NEW} $R6
      ${if} ${FileExists} "$R6"
      ${andIf} $R7 != $appExe
        StrCpy ${NEW} ""
      ${endIf}
    ${endIf}
  ${elseIf} $R7 == $appExe
    ClearErrors
    Rename "$R6" "${NEW}"
    ${if} ${Errors}
      StrCpy ${NEW} $R6
    ${endIf}
  ${endIf}
  ${if} ${NEW} != ""
    ${if} ${FileExists} "${NEW}"
      WinShell::SetLnkAUMI "${NEW}" "${APP_ID}"
    ${elseIf} $keepShortcuts == "false"
      !insertmacro APIMES_STUDIO_REWRITE_SHORTCUT ${NEW}
    ${endIf}
  ${endIf}
  ClearErrors
!macroend

!macro customInstallShortcuts
  !insertmacro APIMES_INSTALL_SHORTCUT $newStartMenuLink $SMPROGRAMS
  ${ifNot} ${isNoDesktopShortcut}
    !insertmacro APIMES_INSTALL_SHORTCUT $newDesktopLink $DESKTOP
  ${endIf}
!macroend

!macro APIMES_REMOVE_SHORTCUT LINK
  StrCpy $R5 "${LINK}"
  ${if} ${FileExists} "$R5"
    !insertmacro APIMES_STUDIO_READ_SHORTCUT_TARGET $R5 $R4
    ${if} $R4 == "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      WinShell::UninstShortcut "$R5"
      Delete "$R5"
    ${endIf}
  ${endIf}
  ClearErrors
!macroend

!macro customRemoveShortcuts
  !insertmacro APIMES_REMOVE_SHORTCUT "$newStartMenuLink"
  !insertmacro APIMES_REMOVE_SHORTCUT "$newDesktopLink"
  !insertmacro APIMES_REMOVE_SHORTCUT "$SMPROGRAMS\${PRODUCT_FILENAME}.lnk"
  !insertmacro APIMES_REMOVE_SHORTCUT "$DESKTOP\${PRODUCT_FILENAME}.lnk"
!macroend

!macro customInstall
  ; Both interactive installs and updates. Never schedule deletion across a rollback.
  Delete "$INSTDIR\resources\runtime\bun-aot\orca-runtime.exe"
  ClearErrors
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "${SHORTCUT_NAME}"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_PROGID "${MARKDOWN_PROGID}" "Markdown Document"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_PROGID "${TABULAR_PROGID}" "Tabular Document"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_OPEN_WITH ".md" "${MARKDOWN_PROGID}"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_OPEN_WITH ".markdown" "${MARKDOWN_PROGID}"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_OPEN_WITH ".mdx" "${MARKDOWN_PROGID}"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_OPEN_WITH ".csv" "${TABULAR_PROGID}"
  !insertmacro APIMES_STUDIO_REGISTER_DOCUMENT_OPEN_WITH ".tsv" "${TABULAR_PROGID}"
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endIf}
  !insertmacro APIMES_STUDIO_REPAIR_MOVED_SHORTCUT "$QUICKLAUNCH\User Pinned\TaskBar\${PRODUCT_FILENAME}.lnk"
  !insertmacro APIMES_STUDIO_REPAIR_MOVED_SHORTCUT "$QUICKLAUNCH\User Pinned\TaskBar\${SHORTCUT_NAME}.lnk"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endIf}
  ClearErrors
  ; Why: Explorer caches the association list until told otherwise.
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
  !ifndef BUILD_UNINSTALLER
    ; COMPAT(win-onehop-bridge): remove once SignPath->Azure switch completes and bridge release B is retired.
    ; Sync filename with WINDOWS_UPDATE_ORIGIN_FILENAME in src/main/updater/windows-bridge-onehop/config.ts.
    Delete "$INSTDIR\resources\windows-update-origin.txt"
    ${if} ${isUpdated}
    ${andIf} $orcaPreviousDisplayVersion != ""
      Push $R0
      ClearErrors
      FileOpen $R0 "$INSTDIR\resources\windows-update-origin.txt" w
      ${ifNot} ${Errors}
        FileWrite $R0 "$orcaPreviousDisplayVersion"
        FileClose $R0
      ${endIf}
      ClearErrors
      Pop $R0
    ${endIf}
  !endif
  !insertmacro APIMES_STUDIO_REMOVE_INSTALL_LOCK
!macroend

; Relocated hosts escape $INSTDIR’s process/file sweep, surviving updates but requiring real-uninstall cleanup.
; Keep ${isUpdated}: uninstallOldVersion runs this hook on every update and must preserve terminals.
; Sync the LOCALAPPDATA root (the product name) with localHostRootName() in
; src/main/daemon/executable-host/windows/daemon-host-relocation.ts;
; see docs/reference/windows-daemon-host-relocation.md.
!macro customUnInstall
  DeleteRegValue SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName"
  ${ifNot} ${isUpdated}
    Push $0
    Push $1
    Push $2
    ; The verbatim app exe and an older renamed host both need cleanup, scoped to the current user
    ; like upstream KILL_PROCESS. NSIS expands USERNAME directly, avoiding two cmd.exe spawns.
    ReadEnvStr $1 USERNAME
    ${if} $1 == ""
      ; taskkill rejects an empty user filter and kills nothing. Fall back unfiltered if the normally set USERNAME is absent.
      StrCpy $2 ""
    ${else}
      StrCpy $2 '/FI "USERNAME eq $1"'
    ${endIf}
    nsExec::Exec 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" $2'
    Pop $0
    nsExec::Exec 'taskkill /F /IM "orca-terminal-daemon.exe" $2'
    Pop $0
    ; WSL hosts: the detached wsl.exe holders and each host's server keep their distros running. Orca
    ; ends only the holders its profile recorded, each checked by pid, start time and command line.
    ; The last install for this user also stops each recorded host's server in a running distro: the
    ; HKCU/HKLM twin shares this userData, its host records and those servers, so it keeps them.
    ; Only a userData with a holder folder or WSL host records launches it: everyone who never ran a
    ; WSL host sees nothing here. These are the folders Electron's userData (app.getName()) can be, as the
    ; deleteAppData step lists them; a custom --user-data-dir can't be known here.
    ; Sync the flags with WSL_HOLDER_UNINSTALL_FLAG and WSL_SERVER_UNINSTALL_FLAG in
    ; src/main/startup/uninstall/wsl-holder-uninstall-preflight.ts.
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endIf}
    !insertmacro APIMES_STUDIO_STOP_DAEMON_HOSTS
    ; The daemons ended above did not crash; sync with src/main/daemon/launch/bun-daemon-run-record.ts.
    Delete "$APPDATA\${APP_FILENAME}\daemon\bun-daemon-run-*.json"
    !ifdef APP_PRODUCT_FILENAME
      Delete "$APPDATA\${APP_PRODUCT_FILENAME}\daemon\bun-daemon-run-*.json"
    !endif
    !ifdef APP_PACKAGE_NAME
      Delete "$APPDATA\${APP_PACKAGE_NAME}\daemon\bun-daemon-run-*.json"
    !endif
    StrCpy $1 ""
    StrCpy $2 ""
    ${if} ${FileExists} "$APPDATA\${APP_FILENAME}\wsl-distro-holders\*.json"
      StrCpy $1 "1"
    ${endIf}
    ${if} ${FileExists} "$APPDATA\${APP_FILENAME}\apimes-studio-wsl-host-deployments.json"
      StrCpy $2 "1"
    ${endIf}
    !ifdef APP_PRODUCT_FILENAME
      ${if} ${FileExists} "$APPDATA\${APP_PRODUCT_FILENAME}\wsl-distro-holders\*.json"
        StrCpy $1 "1"
      ${endIf}
      ${if} ${FileExists} "$APPDATA\${APP_PRODUCT_FILENAME}\apimes-studio-wsl-host-deployments.json"
        StrCpy $2 "1"
      ${endIf}
    !endif
    !ifdef APP_PACKAGE_NAME
      ${if} ${FileExists} "$APPDATA\${APP_PACKAGE_NAME}\wsl-distro-holders\*.json"
        StrCpy $1 "1"
      ${endIf}
      ${if} ${FileExists} "$APPDATA\${APP_PACKAGE_NAME}\apimes-studio-wsl-host-deployments.json"
        StrCpy $2 "1"
      ${endIf}
    !endif
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
    ${if} $2 == "1"
      !insertmacro APIMES_STUDIO_OTHER_INSTALL_STATE $2
    ${endIf}
    ${if} $2 == "none"
      nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --orca-uninstall-release-wsl-holders --orca-uninstall-stop-wsl-servers'
      Pop $0
    ${elseIf} $1 == "1"
      nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --orca-uninstall-release-wsl-holders'
      Pop $0
    ${endIf}
    ; Agent hook entries call the ~/.orca\agent-hooks scripts by bare path. Those scripts outlive the
    ; app, but once that folder is removed every agent fails a hook per event, so the last Orca for
    ; this user takes the entries out. Another install, or an unreadable registry, keeps them.
    ; Best effort: the exit code never blocks uninstall.
    ; Sync the flag with AGENT_HOOKS_UNINSTALL_FLAG in src/main/startup/uninstall/agent-hooks-uninstall-preflight.ts.
    !insertmacro APIMES_STUDIO_OTHER_INSTALL_STATE $1
    ${if} $1 == "none"
      nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --orca-uninstall-remove-agent-hooks'
      Pop $0
    ${endIf}
    ; The `orca` command's PATH entry (Settings → Command line) would otherwise outlive the app.
    !insertmacro APIMES_STUDIO_REMOVE_USER_PATH_ENTRY "$INSTDIR\resources\bin"
    ; Remove relocated daemon-host mirrors only when no other install remains for this user.
    ; Under per-machine ($installMode == "all"), switch to current so $LOCALAPPDATA resolves to
    ; AppData\Local instead of C:\ProgramData.
    ${if} $1 == "none"
      ; Give the OS a moment to release the image lock before removing the tree.
      Sleep 500
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endIf}
      ; APP_PRODUCT_FILENAME is defined only when it differs from APP_FILENAME.
      !ifdef APP_PRODUCT_FILENAME
        RMDir /r "$LOCALAPPDATA\${APP_PRODUCT_FILENAME}\daemon-host"
        RMDir /r "$LOCALAPPDATA\${APP_PRODUCT_FILENAME}\daemon-host-profiles"
      !else
        RMDir /r "$LOCALAPPDATA\${APP_FILENAME}\daemon-host"
        RMDir /r "$LOCALAPPDATA\${APP_FILENAME}\daemon-host-profiles"
      !endif
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endIf}
    ${endIf}
    Pop $2
    Pop $1
    Pop $0
  ${endIf}
  ; customInstall rewrites associations on every update, so remove them during uninstallOldVersion too.
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${MARKDOWN_PROGID}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${TABULAR_PROGID}"
  !insertmacro APIMES_STUDIO_UNREGISTER_DOCUMENT_OPEN_WITH ".md" "${MARKDOWN_PROGID}"
  !insertmacro APIMES_STUDIO_UNREGISTER_DOCUMENT_OPEN_WITH ".markdown" "${MARKDOWN_PROGID}"
  !insertmacro APIMES_STUDIO_UNREGISTER_DOCUMENT_OPEN_WITH ".mdx" "${MARKDOWN_PROGID}"
  !insertmacro APIMES_STUDIO_UNREGISTER_DOCUMENT_OPEN_WITH ".csv" "${TABULAR_PROGID}"
  !insertmacro APIMES_STUDIO_UNREGISTER_DOCUMENT_OPEN_WITH ".tsv" "${TABULAR_PROGID}"
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
  !insertmacro APIMES_STUDIO_DELETE_APP_DATA
!macroend
