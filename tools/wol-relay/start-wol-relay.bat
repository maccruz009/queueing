@echo off
rem Starts the MMG Queue Wake-on-LAN relay in the background (no window).
rem To start it automatically, put a shortcut to this file in shell:startup
rem
rem Only one copy may run: if a relay already answers on port 8025, this does nothing.
rem (Two copies both bind the port on Windows, and requests go to either - OPEN-ISSUES #12.)
powershell -NoProfile -Command "try { $null = Invoke-WebRequest -Uri 'http://127.0.0.1:8025/health' -UseBasicParsing -TimeoutSec 3; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
    echo The Wake-on-LAN relay is already running. Nothing to start.
    ping -n 4 127.0.0.1 >nul
    exit /b 0
)
start "" pythonw "%~dp0wol_relay.py"
