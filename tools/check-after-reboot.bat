@echo off
rem MMG Queue: after-restart check (read-only). Double-click a few minutes after signing in.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0check-after-reboot.ps1"
pause
