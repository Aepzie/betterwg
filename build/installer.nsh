; Before the files go, let betterwg undo what it changed on the system:
; WireGuard's own program back in place, kill switch rules removed, start task
; deleted. Skipped when the uninstaller only runs as part of an update.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --uninstall'
  ${endIf}
!macroend
