!ifndef BUILD_UNINSTALLER
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW apimesShowProgress
  Var apimesStep
  Var apimesCopyHint
  Var apimesFailureTitle
  !define MUI_PAGE_HEADER_SUBTEXT "$apimesCopyHint"
  !define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "$apimesFailureTitle"
  !define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "$apimesCopyHint"

  !macro apimesInitProgress
    ${IfNot} ${Silent}
      ${If} $LANGUAGE == 2052
      ${OrIf} $LANGUAGE == 1028
        StrCpy $apimesCopyHint "右键单击下方列表可复制安装日志。"
        StrCpy $apimesFailureTitle "安装失败"
      ${Else}
        StrCpy $LANGUAGE 1033
        StrCpy $apimesCopyHint "Right-click the list below to copy the installation log."
        StrCpy $apimesFailureTitle "Installation failed"
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customHeader
    Function apimesShowProgress
      ; modern.exe places the decorative icon at the right edge of the header.
      GetDlgItem $0 $HWNDPARENT 1039
      ShowWindow $0 ${SW_HIDE}
    FunctionEnd
  !macroend

  !macro apimesLog EN ZH
    ${IfNot} ${Silent}
      ${If} $LANGUAGE == 1033
        StrCpy $apimesStep "${EN}"
      ${Else}
        StrCpy $apimesStep "${ZH}"
      ${EndIf}
      SetDetailsPrint both
      DetailPrint "$apimesStep"
      SetDetailsPrint none
    ${EndIf}
  !macroend

  !macro apimesExtract FILE
    ${If} ${Silent}
      Nsis7z::Extract "${FILE}"
    ${Else}
      !insertmacro apimesLog "Extracting files" "正在解压文件"
      Nsis7z::ExtractWithDetails "${FILE}" "$apimesStep %s"
      ${IfNot} ${FileExists} "$OUTDIR\${APP_EXECUTABLE_FILENAME}"
      ${OrIfNot} ${FileExists} "$OUTDIR\resources\app.asar"
        !insertmacro apimesFail
      ${EndIf}
    ${EndIf}
  !macroend
!endif

!macro apimesFail
  !insertmacro apimesAbortVisible
  Quit
!macroend

!macro apimesAbortVisible
  !ifndef BUILD_UNINSTALLER
    ${IfNot} ${Silent}
      !insertmacro APIMES_STUDIO_RELEASE_OWNED_INSTALL_LOCK
      SetDetailsPrint both
      ${If} $LANGUAGE == 1033
        Abort "$apimesFailureTitle: $apimesStep"
      ${Else}
        Abort "$apimesFailureTitle：$apimesStep"
      ${EndIf}
    ${EndIf}
  !endif
!macroend
