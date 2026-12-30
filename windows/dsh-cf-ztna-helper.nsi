; Self-extracting Windows installer for dsh-cf-ztna-helper.
; Build with makensis /DVERSION=x.y.z /DARCH=x64 /DCLOUDFLARED=path /DSHA256=hex

Unicode True
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef ARCH
  !define ARCH "x64"
!endif
!ifndef CLOUDFLARED
  !error "CLOUDFLARED define is required"
!endif
!ifndef SHA256
  !error "SHA256 define is required"
!endif

!if "${ARCH}" == "x64"
  OutFile "..\dist\dsh-cf-ztna-helper-windows-x64-setup.exe"
!else if "${ARCH}" == "x86"
  OutFile "..\dist\dsh-cf-ztna-helper-windows-x86-setup.exe"
!else
  !error "Unsupported ARCH: ${ARCH}"
!endif

Name "dsh-cf-ztna-helper"
BrandingText "dsh-cf-ztna-helper"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\dsh-cf-ztna-helper"
InstallDirRegKey HKCU "Software\dsh-cf-ztna-helper" "InstallDir"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "dsh-cf-ztna-helper"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Cloudflare Access helper for DeepSeek Harness"
VIAddVersionKey "LegalCopyright" "MIT"

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${If} "${ARCH}" == "x64"
    ${IfNot} ${RunningX64}
      MessageBox MB_OK|MB_ICONSTOP "This x64 installer requires 64-bit Windows."
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Install dsh-cf-ztna-helper"
  SetOutPath "$INSTDIR"
  File "..\package.json"
  File "..\cordis.patch.yml"
  File "..\icon.svg"
  File "..\README.md"
  File "..\LICENSE"
  File "..\AGENTS.md"
  File "..\bootstrap.ps1"
  File "..\bootstrap.sh"
  File "..\install.mjs"
  File "..\uninstall.mjs"
  ; NSIS File /r copies the contents of a directory into the current output
  ; path, so set each subdirectory explicitly instead of flattening them.
  SetOutPath "$INSTDIR\lib"
  File /r "..\lib\*.*"
  SetOutPath "$INSTDIR\plugin"
  File /r "..\plugin\*.*"
  SetOutPath "$INSTDIR\patches"
  File /r "..\patches\*.*"
  SetOutPath "$INSTDIR\locale"
  File /r "..\locale\*.*"
  SetOutPath "$INSTDIR"
  File /oname=cloudflared.exe "${CLOUDFLARED}"
  SetOutPath "$INSTDIR\windows"
  File "install.ps1"
  File "uninstall.ps1"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  WriteRegStr HKCU "Software\dsh-cf-ztna-helper" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\dsh-cf-ztna-helper" "Version" "${VERSION}"
  WriteRegStr HKCU "Software\dsh-cf-ztna-helper" "Arch" "${ARCH}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "DisplayName" "Cloudflare ZTNA Helper"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "Publisher" "Kinsman4249"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "URLInfoAbout" "https://github.com/Kinsman4249/dsh-cf-ztna-helper"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper" "NoRepair" 1

  DetailPrint "Running setup checks..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\windows\install.ps1" -InstallDir "$INSTDIR" -BundledCloudflared "$INSTDIR\cloudflared.exe" -PluginDir "$INSTDIR" -ExpectedSha256 "${SHA256}"'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONEXCLAMATION "The post-install setup script exited with code $0. Run $INSTDIR\windows\install.ps1 manually to finish setup."
  ${EndIf}
SectionEnd

Section "Uninstall"
  DetailPrint "Removing DSH profile plugin and user PATH entry..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\windows\uninstall.ps1" -InstallDir "$INSTDIR"'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONEXCLAMATION "Profile cleanup exited with code $0. AppData cleanup will continue."
  ${EndIf}

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\dsh-cf-ztna-helper"
  DeleteRegKey HKCU "Software\dsh-cf-ztna-helper"
  RMDir /r "$INSTDIR"
SectionEnd
