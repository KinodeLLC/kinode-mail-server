[Setup]
AppName=Kinode Mail Server
AppId=hMailServer
DefaultDirName={commonpf}\hMailServer
DefaultGroupName=Kinode Mail Server
PrivilegesRequired=admin
SolidCompression=yes
WizardImageFile=setup.bmp
LicenseFile=license.rtf
AllowNoIcons=yes
Uninstallable=true
DirExistsWarning=no
CreateAppDir=true
; Kinode Mail ships with Node.js 22 and WinSW.NET461. The integrated installer
; supports Windows 10 version 1607 and later, where both runtimes can start.
MinVersion=10.0.14393
