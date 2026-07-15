@echo off
REM Double-click this to set up the widget on a new Windows machine.
REM It just runs setup.ps1 with the execution policy bypassed for this call.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
echo.
pause
