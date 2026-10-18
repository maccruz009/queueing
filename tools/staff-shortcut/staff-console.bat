@echo off
rem ============================================================================
rem  MEDQ - Staff console launcher (started by the "MEDQ Staff Console" shortcut)
rem
rem  Opens the Staff console as its own app window (no tabs, no address bar) with:
rem   - its own Chrome profile, so it gets its own taskbar button apart from normal
rem     browsing, and the staff sign-in stays put (tick "Keep me signed in" once)
rem   - no background slow-downs, so the "new patient" title blink keeps up while
rem     the window is minimized or behind other programs
rem   - the address http://localhost:5193 when this PC forwards it to the server (set up
rem     by install-staff-shortcut.bat run as administrator) or is the server itself. Chrome allows the console's
rem     optional "Pop out" window (a small console kept on top of other programs) only on a
rem     secure address, and localhost is one. Without the forwarding it opens the server's
rem     address as before, with everything but Pop out.
rem  and starts flash-watch.ps1 (hidden), which flashes the taskbar button orange when
rem  that title blinks (a new patient joined the queue).
rem  Installed by install-staff-shortcut.bat; check SERVER below.
rem ============================================================================

set "SERVER=192.168.30.204"
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo Google Chrome was not found on this PC. Install Chrome, then try again.
  pause
  exit /b 1
)

rem No --window-size: Chrome would give the Pop out window that size too (Chrome remembers
rem the console window's own size and place).
rem localhost when something answers there (this PC forwards ports 5193 and 8023 to the
rem server, or this PC is the server), else the server itself.
set "HOST=%SERVER%"
powershell -NoProfile -Command "try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 5193); $c.Close(); exit 0 } catch { exit 1 }" && set "HOST=localhost"

start "" "%CHROME%" --app="http://%HOST%:5193/staff" --user-data-dir="%LOCALAPPDATA%\MEDQStaff" ^
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows ^
  --no-first-run --disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required

if exist "%~dp0flash-watch.ps1" start "" /min powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0flash-watch.ps1"
