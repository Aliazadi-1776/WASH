@echo off
setlocal
set "wash_root=%~dp0.."
if exist "%wash_root%\bin\wash-app.exe" (
  "%wash_root%\bin\wash-app.exe" %*
) else if exist "%wash_root%\target\debug\wash-app.exe" (
  "%wash_root%\target\debug\wash-app.exe" %*
) else if exist "%wash_root%\target\release\wash-app.exe" (
  "%wash_root%\target\release\wash-app.exe" %*
) else (
  echo Build WASH first: npm run build 1>&2
  exit /b 1
)
exit /b %errorlevel%
