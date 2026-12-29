; The uninstaller removes the program and its Chrome registration. It never touches the PROJECT_APEX data folder.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.apex.connect"
  DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.apex.connect"
!macroend
