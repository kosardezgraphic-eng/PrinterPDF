!macro customInstall
  ${ifNot} ${isUpdated}
    InitPluginsDir
    ${If} ${FileExists} "$INSTDIR\resources\scripts\install-virtual-printer.ps1"
      CopyFiles /SILENT "$INSTDIR\resources\scripts\install-virtual-printer.ps1" "$PLUGINSDIR\install-virtual-printer.ps1"
      ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
        ExecWait '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Silent'
      ${Else}
        ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Silent'
      ${EndIf}
    ${EndIf}
  ${endIf}
!macroend

!macro customUnInstall
  InitPluginsDir
  ${If} ${FileExists} "$INSTDIR\resources\scripts\install-virtual-printer.ps1"
    CopyFiles /SILENT "$INSTDIR\resources\scripts\install-virtual-printer.ps1" "$PLUGINSDIR\install-virtual-printer.ps1"
    ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      ExecWait '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Uninstall -Silent'
    ${Else}
      ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\install-virtual-printer.ps1" -SpoolPath "$LOCALAPPDATA\PrintStudioPro\VirtualSpool\incoming-job.pdf" -Uninstall -Silent'
    ${EndIf}
  ${EndIf}
!macroend
