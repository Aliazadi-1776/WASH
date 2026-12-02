param([Parameter(Mandatory)][string]$Root, [Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('wash installer test ' + [Guid]::NewGuid())
$install = Join-Path $testRoot 'WASH app'
$profileDir = Join-Path $env:APPDATA 'wash'
$sentinel = Join-Path $profileDir ('.installer-sentinel-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Force $testRoot,$profileDir | Out-Null
Set-Content -LiteralPath $sentinel -Value 'retain profile data'
try {
    $setup = Join-Path $Root "deliverables\WASH-v$Version-windows-x64-setup.exe"
    $process = Start-Process $setup -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-',('/DIR="' + $install + '"')) -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Installer failed: $($process.ExitCode)" }
    $runtime = Join-Path $install 'tools\node\node.exe'
    $actual = & $runtime (Join-Path $install 'scripts\launch.mjs') --version
    if ($LASTEXITCODE -ne 0 -or $actual -ne "WASH $Version") { throw 'Installed CLI did not run' }
    $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'WASH.lnk'
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($menu)
    if ($shortcut.TargetPath -ne (Join-Path $install 'bin\wash-app.exe')) { throw 'Start-menu target incorrect' }
    if ($shortcut.IconLocation -notlike '*\assets\wash.ico*') { throw 'Pixel icon is missing' }
    $env:WASH_NODE = $runtime
    & (Join-Path $Root 'target\debug\examples\host-smoke.exe') $install
    if ($LASTEXITCODE -ne 0) { throw 'Installed app failed the native ConPTY test' }
    & (Join-Path $Root 'tests\packaging\windows-desktop.ps1') -Root $install
    Set-Content -LiteralPath (Join-Path $install 'user-note.txt') -Value 'keep user-created file'
    $uninstaller = Join-Path $install 'unins000.exe'
    $process = Start-Process $uninstaller -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART') -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Uninstaller failed: $($process.ExitCode)" }
    if (Test-Path $runtime) { throw 'Bundled runtime remains after uninstall' }
    if (Test-Path $menu) { throw 'Start-menu entry remains after uninstall' }
    if ((Get-Content -LiteralPath $sentinel) -ne 'retain profile data') { throw 'Profile data was altered' }
    if ((Get-Content -LiteralPath (Join-Path $install 'user-note.txt')) -ne 'keep user-created file') { throw 'Uninstaller deleted a user-created file' }
    Write-Output 'PASS: EXE install, Start-menu pixel icon, native ConPTY and uninstall preserve user data'
} finally {
    Remove-Item -LiteralPath $sentinel -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}
