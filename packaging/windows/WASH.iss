#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef SourceDir
  #error SourceDir is required
#endif

[Setup]
AppId={{C0694660-CE04-42DD-A6F0-34ED7ED03B08}
AppName=WASH
AppVersion={#AppVersion}
AppPublisher=Aliazadi-1776
AppPublisherURL=https://github.com/Aliazadi-1776/WASH
AppSupportURL=https://github.com/Aliazadi-1776/WASH/issues
DefaultDirName={localappdata}\Programs\WASH
DefaultGroupName=WASH
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputBaseFilename=WASH-v{#AppVersion}-windows-x64-setup
SetupIconFile=..\..\assets\wash.ico
UninstallDisplayIcon={app}\assets\wash.ico
VersionInfoVersion={#AppVersion}.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\WASH"; Filename: "{app}\bin\wash-app.exe"; WorkingDir: "{%USERPROFILE}"; IconFilename: "{app}\assets\wash.ico"; AppUserModelID: "io.github.aliazadi1776.Wash"
Name: "{autodesktop}\WASH"; Filename: "{app}\bin\wash-app.exe"; WorkingDir: "{%USERPROFILE}"; IconFilename: "{app}\assets\wash.ico"; AppUserModelID: "io.github.aliazadi1776.Wash"; Tasks: desktopicon

; Inno Setup tracks installed files for uninstall. User profiles and keyrings
; live outside {app}; no UninstallDelete rules or recursive user-data deletion.
