@echo off
rem ============================================================================
rem  MMG Queue - kiosk launcher (run on each patient kiosk PC)
rem
rem  Opens the patient kiosk full screen in Chrome with:
rem   - silent printing: tickets print straight to the Windows DEFAULT printer
rem     (set the ticket printer as default and print a Windows test page first)
rem   - no pinch-zoom or swipe-back on touch screens
rem   - its own Chrome profile, so the pairing survives normal browsing/cache clears
rem  and tells the kiosk this PC's name, LAN IP and MAC (for pairing and Wake-on-LAN).
rem  Also starts the hidden power helper used by Auto shutdown.
rem
rem  Setup: copy this file to the PC (e.g. C:\MMG\start-kiosk.bat), check SERVER and
rem  CHROME below, run  start-kiosk.bat pair  once and add the kiosk in
rem  Admin -> Kiosks -> Add kiosk. Then press Win+R, type  shell:startup  and put a
rem  shortcut to this file there.
rem ============================================================================

set "SERVER=192.168.30.204"
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"

rem LAN IP + MAC of the adapter that has the default gateway
set "IP="
set "MAC="
for /f "usebackq tokens=1,2" %%a in (`powershell -NoProfile -Command "$c = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1; if ($c) { '{0} {1}' -f $c.IPv4Address.IPAddress, ($c.NetAdapter.MacAddress -replace '-',':') }"`) do (
  set "IP=%%a"
  set "MAC=%%b"
)

set "URL=http://%SERVER%:5193/kiosk?launcher=1&host=%COMPUTERNAME%&ip=%IP%&mac=%MAC%"
if /i "%~1"=="pair" set "URL=%URL%&pair=1"

rem Wait for the queue server before opening Chrome. After a power cut the server PC
rem (Docker) can take minutes to come up; opening Chrome too early leaves an error page.
rem Checks the API every 5 s for up to 10 minutes, then opens Chrome anyway.
set /a TRIES=0
:waitserver
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 'http://%SERVER%:8023/api/kiosk/departments' | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 goto serverup
set /a TRIES+=1
if %TRIES% GEQ 120 goto serverup
timeout /t 5 /nobreak >nul
goto waitserver
:serverup

rem Power helper for Auto shutdown (Admin -> PC & remote): the latest copy is fetched from
rem the queue server at every start and runs hidden, asking the server once a minute.
set "HELPER=%LOCALAPPDATA%\MMGQueue\power-helper.ps1"
if not exist "%LOCALAPPDATA%\MMGQueue" mkdir "%LOCALAPPDATA%\MMGQueue"
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 'http://%SERVER%:5193/device/power-helper.ps1' -OutFile '%HELPER%' } catch { }"
if defined MAC if exist "%HELPER%" start "" powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%HELPER%" -Server %SERVER% -Mac %MAC%

start "" "%CHROME%" --kiosk --kiosk-printing --disable-pinch --overscroll-history-navigation=0 ^
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows ^
  --noerrdialogs --disable-session-crashed-bubble --disable-infobars --no-first-run ^
  --user-data-dir="%LOCALAPPDATA%\MMGKiosk" "%URL%"
