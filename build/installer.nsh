; GlassBrowser: regisztráció böngészőként a Windows "Alapértelmezett alkalmazások" listájába (felhasználónként, HKCU)
!macro customInstall
  WriteRegStr HKCU "Software\Classes\GlassBrowserHTML" "" "GlassBrowser HTML dokumentum"
  WriteRegStr HKCU "Software\Classes\GlassBrowserHTML" "FriendlyTypeName" "GlassBrowser HTML dokumentum"
  WriteRegStr HKCU "Software\Classes\GlassBrowserHTML\Application" "ApplicationName" "GlassBrowser"
  WriteRegStr HKCU "Software\Classes\GlassBrowserHTML\Application" "ApplicationIcon" "$INSTDIR\GlassBrowser.exe,0"
  WriteRegStr HKCU "Software\Classes\GlassBrowserHTML\DefaultIcon" "" "$INSTDIR\GlassBrowser.exe,0"
  WriteRegStr HKCU "Software\Classes\GlassBrowserHTML\shell\open\command" "" '"$INSTDIR\GlassBrowser.exe" "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser" "" "GlassBrowser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\DefaultIcon" "" "$INSTDIR\GlassBrowser.exe,0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\shell\open\command" "" '"$INSTDIR\GlassBrowser.exe"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities" "ApplicationName" "GlassBrowser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities" "ApplicationIcon" "$INSTDIR\GlassBrowser.exe,0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities" "ApplicationDescription" "Gyors, üveg stílusú böngésző beépített hirdetésblokkolóval"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities\FileAssociations" ".htm" "GlassBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities\FileAssociations" ".html" "GlassBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities\FileAssociations" ".pdf" "GlassBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities\URLAssociations" "http" "GlassBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities\URLAssociations" "https" "GlassBrowserHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities\StartMenu" "StartMenuInternet" "GlassBrowser"
  WriteRegStr HKCU "Software\RegisteredApplications" "GlassBrowser" "Software\Clients\StartMenuInternet\GlassBrowser\Capabilities"
!macroend
!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\GlassBrowserHTML"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\GlassBrowser"
  DeleteRegValue HKCU "Software\RegisteredApplications" "GlassBrowser"
!macroend
