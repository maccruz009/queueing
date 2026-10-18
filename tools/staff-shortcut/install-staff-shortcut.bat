@echo off
rem ============================================================================
rem  MEDQ - install the "MEDQ Staff Console" shortcut on a staff PC
rem
rem  Copies staff-console.bat to the PC, downloads the MEDQ icon from the server and
rem  creates a "MEDQ Staff Console" shortcut on the Desktop and in the Start menu.
rem
rem  Usage (keep staff-console.bat and flash-watch.ps1 in the same folder as this file):
rem    install-staff-shortcut.bat           Desktop + Start menu
rem    install-staff-shortcut.bat startup   also open the console when Windows starts
rem
rem  Run as administrator (or from MeshCentral, which runs as SYSTEM) to install for
rem  every user of the PC; run normally to install for the current user only.
rem  As administrator it also makes this PC forward localhost:5193 and localhost:8023 to
rem  the server, so the console opens on http://localhost:5193: Chrome only allows the
rem  console's optional "Pop out" window on a secure address, and localhost is one.
rem  (Undo:  netsh interface portproxy reset)
rem ============================================================================

set "SERVER=192.168.30.204"
set "HERE=%~dp0"
if not exist "%HERE%staff-console.bat" (
  echo staff-console.bat must be in the same folder as this file.
  pause
  exit /b 1
)

rem Administrator / SYSTEM: install for all users. Otherwise: just this user.
net session >nul 2>&1
if errorlevel 1 (
  set "DEST=%LOCALAPPDATA%\MEDQ"
  set "SCOPE=user"
) else (
  set "DEST=%ProgramData%\MEDQ"
  set "SCOPE=all"
)
if not exist "%DEST%" mkdir "%DEST%"
copy /y "%HERE%staff-console.bat" "%DEST%\staff-console.bat" >nul || (echo Could not copy the launcher to %DEST%. & pause & exit /b 1)
rem Taskbar flash for new patients (optional: without it only the window title blinks).
if exist "%HERE%flash-watch.ps1" (copy /y "%HERE%flash-watch.ps1" "%DEST%\flash-watch.ps1" >nul) else (echo flash-watch.ps1 not found next to this file; the taskbar button won't flash.)

rem Administrator only: forward this PC's localhost:5193 (screens) and localhost:8023 (API) to
rem the server, for IPv4 and IPv6 localhost. Kept by Windows across restarts (IP Helper service).
if "%SCOPE%"=="all" (
  for %%P in (5193 8023) do (
    netsh interface portproxy delete v4tov4 listenport=%%P listenaddress=127.0.0.1 >nul 2>&1
    netsh interface portproxy delete v6tov4 listenport=%%P listenaddress=::1 >nul 2>&1
    netsh interface portproxy add v4tov4 listenport=%%P listenaddress=127.0.0.1 connectport=%%P connectaddress=%SERVER% >nul
    netsh interface portproxy add v6tov4 listenport=%%P listenaddress=::1 connectport=%%P connectaddress=%SERVER% >nul
  )
  sc config iphlpsvc start= auto >nul
  net start iphlpsvc >nul 2>&1
  echo Pop out ready: the console will open on http://localhost:5193 ^(staff sign in once more^).
) else (
  echo Not administrator: the optional Pop out window stays off on this PC. Run this file as administrator to enable it.
)

rem Icon from the server (the same MEDQ logo as the app). Without it the shortcut keeps Chrome's icon.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 'http://%SERVER%:5193/medq.ico' -OutFile '%DEST%\medq.ico'; exit 0 } catch { exit 1 }"
if errorlevel 1 echo Could not download the icon from %SERVER%; the shortcut will use the default icon.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$all = '%SCOPE%' -eq 'all';" ^
  "$desk = if ($all) { [Environment]::GetFolderPath('CommonDesktopDirectory') } else { [Environment]::GetFolderPath('Desktop') };" ^
  "$menu = if ($all) { [Environment]::GetFolderPath('CommonPrograms') } else { [Environment]::GetFolderPath('Programs') };" ^
  "$boot = if ($all) { [Environment]::GetFolderPath('CommonStartup') } else { [Environment]::GetFolderPath('Startup') };" ^
  "$dirs = @($desk, $menu); if ('%~1' -eq 'startup') { $dirs += $boot };" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "foreach ($d in $dirs) { $s = $ws.CreateShortcut((Join-Path $d 'MEDQ Staff Console.lnk'));" ^
  "  $s.TargetPath = '%DEST%\staff-console.bat'; $s.WorkingDirectory = '%DEST%'; $s.WindowStyle = 7;" ^
  "  $s.Description = 'MEDQ Staff Console'; if (Test-Path '%DEST%\medq.ico') { $s.IconLocation = '%DEST%\medq.ico,0' };" ^
  "  $s.Save(); Write-Host ('Created: ' + $s.FullName) }"
if errorlevel 1 (echo Creating the shortcuts failed. & pause & exit /b 1)

echo.
echo Done. Open "MEDQ Staff Console" from the Desktop, sign in once and tick "Keep me signed in".
if /i not "%~1"=="startup" echo To also open it when Windows starts, run:  install-staff-shortcut.bat startup
