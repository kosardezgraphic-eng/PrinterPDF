!macro customInstall
  ; Register .prsp project file extension as the default handler for PrintStudio Pro
  WriteRegStr SHCTX "Software\Classes\.prsp" "" "PrintStudioPro.prsp"
  WriteRegStr SHCTX "Software\Classes\.prsp" "Content Type" "application/x-printstudio-project"
  WriteRegStr SHCTX "Software\Classes\.prsp" "PerceivedType" "document"
  WriteRegStr SHCTX "Software\Classes\.prsp\OpenWithProgids" "PrintStudioPro.prsp" ""
  WriteRegStr SHCTX "Software\Classes\PrintStudioPro.prsp" "" "PrintStudio Pro Project"
  WriteRegStr SHCTX "Software\Classes\PrintStudioPro.prsp" "FriendlyTypeName" "PrintStudio Pro Project"
  WriteRegStr SHCTX "Software\Classes\PrintStudioPro.prsp\DefaultIcon" "" '"$INSTDIR\PrintStudio Pro.exe",0'
  WriteRegStr SHCTX "Software\Classes\PrintStudioPro.prsp\shell" "" "open"
  WriteRegStr SHCTX "Software\Classes\PrintStudioPro.prsp\shell\open" "" "Open with PrintStudio Pro"
  WriteRegStr SHCTX "Software\Classes\PrintStudioPro.prsp\shell\open\command" "" '"$INSTDIR\PrintStudio Pro.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ${ifNot} ${isUpdated}
    InitPluginsDir
    File "/oname=$PLUGINSDIR\install-virtual-printer.ps1" "${PROJECT_DIR}\scripts\install-virtual-printer.ps1"
    IfFileExists "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" 0 +3
      nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Silent'
      Goto +2
      nsExec::ExecToLog '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Silent'
  ${endIf}
!macroend

!macro customUnInstall
  ReadRegStr $0 SHCTX "Software\Classes\.prsp" ""
  ${if} $0 == "PrintStudioPro.prsp"
    DeleteRegValue SHCTX "Software\Classes\.prsp" ""
  ${endIf}
  DeleteRegValue SHCTX "Software\Classes\.prsp\OpenWithProgids" "PrintStudioPro.prsp"
  DeleteRegKey SHCTX "Software\Classes\PrintStudioPro.prsp"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ${ifNot} ${isUpdated}
    InitPluginsDir
    File "/oname=$PLUGINSDIR\install-virtual-printer.ps1" "${PROJECT_DIR}\scripts\install-virtual-printer.ps1"
    IfFileExists "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" 0 +3
      nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Uninstall -Silent'
      Goto +2
      nsExec::ExecToLog '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Uninstall -Silent'
  ${endIf}
!macroend
