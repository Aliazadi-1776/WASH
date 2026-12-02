param([Parameter(Mandatory)][string]$Root)
$ErrorActionPreference = 'Stop'
$directory = Join-Path ([IO.Path]::GetTempPath()) ('wash desktop identity ' + [Guid]::NewGuid())
New-Item -ItemType Directory $directory | Out-Null
$previousConfig = $env:WASH_CONFIG_DIR
$env:WASH_CONFIG_DIR = Join-Path $directory 'config'
$process = $null
try {
    $app = @('bin\wash-app.exe','target\debug\wash-app.exe','target\release\wash-app.exe') |
        ForEach-Object { Join-Path $Root $_ } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $app) { throw 'WASH desktop executable is missing' }
    # Read the embedded EXE icon through Windows' actual shell icon extraction.
    Add-Type -AssemblyName System.Drawing
    $actualIcon = [Drawing.Icon]::ExtractAssociatedIcon($app)
    if (-not $actualIcon) { throw 'The app EXE has no shell icon' }
    $expectedIcon = [Drawing.Icon]::new((Join-Path $Root 'assets\wash.ico'), $actualIcon.Size)
    $actual = $actualIcon.ToBitmap()
    $expected = $expectedIcon.ToBitmap()
    try {
        for ($x=0; $x -lt $actual.Width; $x++) {
            for ($y=0; $y -lt $actual.Height; $y++) {
                if ($actual.GetPixel($x,$y).ToArgb() -ne $expected.GetPixel($x,$y).ToArgb()) {
                    throw 'The app EXE icon does not match the WASH pixel icon'
                }
            }
        }
    } finally {
        $actual.Dispose(); $expected.Dispose(); $actualIcon.Dispose(); $expectedIcon.Dispose()
    }
    $reportPath = Join-Path $directory 'window.json'
    $process = Start-Process -FilePath $app -ArgumentList @('--desktop-check',('"' + $reportPath + '"')) -PassThru
    if (-not $process.WaitForExit(20000)) { throw 'Desktop identity probe did not close within 20 seconds' }
    if (-not (Test-Path -LiteralPath $reportPath)) { throw 'Desktop window did not produce an identity report' }
    $report = Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json
    if ($report.error) { throw "Desktop window failed: $($report.error)" }
    if ($report.appId -ne 'io.github.aliazadi1776.Wash') { throw 'Window AppUserModelID is incorrect' }
    if (-not ($report.visible -and $report.bigIcon -and $report.smallIcon -and $report.cliSuccess)) {
        throw "Desktop window/icon/console/CLI verification failed: $($report | ConvertTo-Json -Compress)"
    }
    Write-Output 'PASS: real Windows desktop console, WASH AppUserModelID, large/small window icons, embedded EXE pixel icon and native CLI'
} finally {
    if ($process -and -not $process.HasExited) {
        & taskkill.exe /PID $process.Id /T /F | Out-Null
    }
    $env:WASH_CONFIG_DIR = $previousConfig
    Remove-Item -LiteralPath $directory -Recurse -Force -ErrorAction SilentlyContinue
}
