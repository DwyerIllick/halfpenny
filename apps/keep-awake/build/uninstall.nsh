; Before the files go, the app takes its lines out of Claude Code's settings and puts the lid setting back. An update leaves them alone.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-setup'
  ${endIf}
!macroend
