Unicode true
RequestExecutionLevel user
Name "OfferWinner ${VERSION}"
OutFile "${OUTPUT}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "OfferWinner"
VIAddVersionKey "FileDescription" "OfferWinner Setup"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "OfferWinner"
VIAddVersionKey "OriginalFilename" "OfferWinner-Setup.exe"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "OfferWinner"
!include "MUI2.nsh"
!define MUI_ICON "..\build\offerwinner.ico"
!define MUI_FINISHPAGE_RUN "$LOCALAPPDATA\Programs\OfferWinner\OfferWinner.lnk"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchAssistant
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

Function LaunchAssistant
  ExecShell "open" "$LOCALAPPDATA\Programs\OfferWinner\OfferWinner.lnk"
FunctionEnd

Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  SetCompress off
  File "Install-Windows.ps1"
  File /oname=release.zip "${ARCHIVE}"
  DetailPrint "Installing OfferWinner ${VERSION}..."
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$PLUGINSDIR\Install-Windows.ps1" -Archive "$PLUGINSDIR\release.zip" -Sha256 ${SHA256} -ExpectedVersion ${VERSION}' $0
  IfErrors failed
  StrCmp $0 0 done
  failed:
    SetErrorLevel 1
    Abort "Installation failed. Check disk space and PowerShell permissions."
  done:
SectionEnd

