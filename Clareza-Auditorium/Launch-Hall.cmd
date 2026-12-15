@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Clareza.ps1" -Hall
if errorlevel 1 pause
