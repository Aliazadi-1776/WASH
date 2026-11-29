@echo off
setlocal
set "wash_root=%~dp0.."
if defined WASH_NODE (
  set "wash_node=%WASH_NODE%"
) else if exist "%wash_root%\tools\node\node.exe" (
  set "wash_node=%wash_root%\tools\node\node.exe"
) else (
  set "wash_node=node"
)
"%wash_node%" "%wash_root%\scripts\launch.mjs" %*
exit /b %errorlevel%
