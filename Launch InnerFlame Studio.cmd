@echo off
cd /d "%~dp0"
if exist "runtime\electron.exe" (
  start "" "%~dp0runtime\electron.exe" "%~dp0."
  exit /b
)
if exist "node_modules\electron\dist\electron.exe" (
  start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
  exit /b
)
echo InnerFlame Studio could not find its Electron runtime.
pause
exit /b 1
