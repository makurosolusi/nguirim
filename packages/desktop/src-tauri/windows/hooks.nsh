; Explorer context-menu "Send with nguirim" for files and folders, per user (HKCU, no admin needed).
; It only passes the selection to the app, which pre-fills the Send list; nothing is sent by itself.
; Untested on real Windows: written to the documented NSIS hook and registry shapes.

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\*\shell\nguirim" "MUIVerb" "Send with nguirim"
  WriteRegStr HKCU "Software\Classes\*\shell\nguirim" "Icon" "$INSTDIR\nguirim-desktop.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\nguirim" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\nguirim\command" "" '"$INSTDIR\nguirim-desktop.exe" --send -- "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\shell\nguirim" "MUIVerb" "Send with nguirim"
  WriteRegStr HKCU "Software\Classes\Directory\shell\nguirim" "Icon" "$INSTDIR\nguirim-desktop.exe"
  WriteRegStr HKCU "Software\Classes\Directory\shell\nguirim" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\nguirim\command" "" '"$INSTDIR\nguirim-desktop.exe" --send -- "%1"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\nguirim"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\nguirim"
!macroend
