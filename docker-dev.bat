@echo off
rem Starts the Docker dev environment and opens the app. Stop with: docker-stop.bat
wsl -d Ubuntu --cd ~/projects/mwc_queueing -- docker compose up -d
if errorlevel 1 (
    echo.
    echo Docker failed to start. Is Docker Desktop running?
    pause
    exit /b 1
)
echo.
echo App: http://192.168.30.204:5193
echo API: http://192.168.30.204:8023/api
echo DB:  http://localhost:8084  (phpMyAdmin, root / secret)
echo TV remote: https://192.168.30.204:4430  (MeshCentral)
start "" http://192.168.30.204:5193
